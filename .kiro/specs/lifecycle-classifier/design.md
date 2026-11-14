# Design Document

## Overview

The Lifecycle Classifier is a pure, deterministic function that takes `PackageSignals` and a reference timestamp (`Date`) and returns a `LifecycleVerdict`. The design follows a clear evaluation pipeline: state classification (using priority-ordered rules) → score calculation (penalty-based system) → reason and epitaph generation.

The classifier is completely stateless and side-effect-free, making it trivially testable and cacheable. All business logic constants are defined at the module level.

## Architecture

The classifier follows a functional pipeline architecture:

```
Input (PackageSignals, Date)
  ↓
State Classification (priority-ordered rules)
  ↓
Score Calculation (penalty accumulation)
  ↓
Reason Generation (collect all applicable reasons)
  ↓
Epitaph Generation (create concise summary)
  ↓
Output (LifecycleVerdict)
```

Each stage is implemented as a separate pure function, with the main `classify` function orchestrating the pipeline.

## Components and Interfaces

### Main Entry Point

```typescript
export function classify(signals: PackageSignals, now: Date): LifecycleVerdict
```

The sole public API. Never calls `Date.now()` internally.

### Internal Helper Functions

```typescript
function classifyState(signals: PackageSignals, now: Date): LifecycleState
```
Evaluates rules 1-5 in priority order and returns the appropriate state.

```typescript
function calculateScore(signals: PackageSignals, now: Date): number
```
Starts at 100, applies all applicable penalties, clamps to [0, 100], and rounds down.

```typescript
function generateReasons(
  signals: PackageSignals,
  state: LifecycleState,
  now: Date
): string[]
```
Collects all human-readable reasons that contributed to the classification.

```typescript
function generateEpitaph(
  signals: PackageSignals,
  state: LifecycleState
): string
```
Creates a short one-liner summary appropriate for the state.

```typescript
function daysSince(date: Date | null, now: Date): number | null
```
Utility function that calculates days elapsed. Returns null if input date is null.

```typescript
function isStale(date: Date | null, now: Date, threshold: number): boolean
```
Utility function that checks if a date is older than the threshold (in days).

### Constants

```typescript
const STALE_DAYS = 730;           // 2 years
const ZOMBIE_DOWNLOADS = 100_000; // weekly downloads threshold

// Score penalties
const PENALTY_DEPRECATED = 60;
const PENALTY_ARCHIVED = 50;
const PENALTY_MISSING = 40;
const PENALTY_VULN_CRITICAL_UNFIXED = 35;
const PENALTY_VULN_UNFIXED = 25;
const PENALTY_VULN_FIXED_UNPATCHED = 10;
const PENALTY_STALENESS_MAX = 30;
const STALENESS_START_YEARS = 1;
const STALENESS_END_YEARS = 5;
```

## Data Models

All types are imported from `packages/core/src/types.ts`:

- `PackageSignals`: Input structure with all package metadata
- `LifecycleVerdict`: Output structure with state, score, reasons, epitaph
- `LifecycleState`: Union type of the five possible states

No new types are introduced by the classifier.

## Classification Logic

### State Classification Rules (Priority Order)

The `classifyState` function evaluates these rules top-to-bottom:

**Rule 1: DEAD**
- `signals.deprecatedMessage !== null` OR
- `signals.repoStatus === 'archived'` OR
- `signals.repoStatus === 'disabled'` OR
- `signals.repoStatus === 'missing'` AND `lastPublishAt` is older than STALE_DAYS

**Rule 2: ZOMBIE**
- Package meets DEAD criteria (Rule 1) AND
- `signals.weeklyDownloads >= ZOMBIE_DOWNLOADS` (treating null as 0)

**Rule 3: DYING**
- Any `signals.vulns[].hasFix === false` OR
- `signals.vulns.length > 0` AND `lastCommitAt` is older than STALE_DAYS

**Rule 4: DORMANT**
- `lastPublishAt` is older than STALE_DAYS AND
- `lastCommitAt` is older than STALE_DAYS AND
- `signals.vulns.length === 0` AND
- Not DEAD or ZOMBIE (rules 1-2 didn't match)

**Rule 5: ALIVE**
- None of the above rules matched

### Score Calculation Algorithm

The `calculateScore` function:

1. Start with `score = 100`
2. If `deprecatedMessage` is set: `score -= PENALTY_DEPRECATED`
3. If `repoStatus === 'archived'`: `score -= PENALTY_ARCHIVED`
4. If `repoStatus === 'missing'`: `score -= PENALTY_MISSING`
5. For each vulnerability:
   - If `hasFix === false` and `severity === 'CRITICAL'`: `score -= PENALTY_VULN_CRITICAL_UNFIXED`
   - Else if `hasFix === false`: `score -= PENALTY_VULN_UNFIXED`
   - Else if `hasFix === true` and `lastCommitAt` older than STALE_DAYS: `score -= PENALTY_VULN_FIXED_UNPATCHED`
6. Calculate staleness penalty (if `lastCommitAt` exists):
   - Calculate years since last commit: `yearsSince = daysSince(lastCommitAt, now) / 365.25`
   - If between 1 and 5 years: linear interpolation from 0 to PENALTY_STALENESS_MAX
   - Formula: `stalePenalty = ((yearsSince - 1) / 4) * PENALTY_STALENESS_MAX`
   - If > 5 years: full penalty of PENALTY_STALENESS_MAX
7. Clamp to [0, 100]: `score = Math.max(0, Math.min(100, score))`
8. Round down: `score = Math.floor(score)`

### Reason Generation

The `generateReasons` function collects messages based on signals present:

- Deprecated: "Package is deprecated"
- Archived repo: "Repository is archived"
- Disabled repo: "Repository is disabled"
- Missing repo: "Repository not found"
- Unfixed vulnerability: "Has {count} unfixed {severity} vulnerability/vulnerabilities"
- Fixed but unpatched: "Has {count} fixed vulnerabilities without new commits in 2+ years"
- Stale commits: "No commits in {years} years"
- Stale publish: "Not published in {years} years"
- High downloads (ZOMBIE): "Still heavily downloaded ({count} weekly)"

Each applicable condition adds one reason string.

### Epitaph Generation

The `generateEpitaph` function creates a concise one-liner based on the most significant signal:

- Priority 1: Deprecation message → "Deprecated {timeframe} ago" or first 50 chars of message
- Priority 2: Archived → "Archived repository"
- Priority 3: Critical unfixed vulns → "{count} critical vulnerabilities"
- Priority 4: Unfixed vulns → "{count} vulnerabilities"
- Priority 5: Stale commits → "No updates in {years} years"
- Priority 6 (ZOMBIE): "Dead but heavily used"
- Default (ALIVE/DORMANT): "Stable and maintained" or "Old but stable"

## Error Handling

The classifier is a pure function with no error conditions. It handles all edge cases:

- **Null dates**: Treated appropriately per business rules (null `lastCommitAt` means no staleness penalty; null `lastPublishAt` treated as infinitely old)
- **Null downloads**: Treated as 0 for ZOMBIE classification
- **Empty arrays**: `vulns.length === 0` is valid (no vulnerabilities)
- **Null e18e**: Not used by classifier, safely ignored

No exceptions are thrown. The function always returns a valid `LifecycleVerdict`.

## Testing Strategy

### Property-Based Testing

This feature is highly suitable for property-based testing using fast-check. The classifier is a pure function with clear invariants that must hold across all inputs.

**Test Configuration:**
- Library: fast-check (already in tech stack)
- Minimum iterations: 100 per property
- All properties referenced by number from Correctness Properties section below

### Unit Testing

Example-based unit tests will cover:
- Specific known packages (e.g., `left-pad`, `lodash`)
- Boundary conditions (exactly 730 days old, exactly 100,000 downloads)
- Combination scenarios (deprecated + archived, multiple vulns)
- Epitaph formatting for various states

### Test File Structure

```
packages/core/src/classifier/
  index.ts                    # Main implementation
  index.test.ts               # Unit tests with examples
  index.pbt.test.ts           # Property-based tests
  helpers.ts                  # Helper functions (daysSince, isStale)
  helpers.test.ts             # Helper function tests
```

## Implementation Notes

1. **Date handling**: All date comparisons use the `now` parameter, never `Date.now()` or `new Date()`
2. **Linear staleness**: Use `(yearsSince - 1) / 4` to map [1, 5] years to [0, 1], then multiply by max penalty
3. **Immutability**: Never mutate `signals` object; all operations are read-only
4. **Round down**: Use `Math.floor()` for final score, not `Math.round()`
5. **Priority order matters**: Check ZOMBIE after DEAD, check DYING before DORMANT
6. **Null-safe**: Every date accessor should handle null gracefully


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The following properties are derived from the blueprint requirements (P1-P8) and acceptance criteria analysis. Each property will be implemented as a property-based test using fast-check with minimum 100 iterations.

### Property 1: Determinism

*For any* PackageSignals and evaluation timestamp, calling the classifier multiple times with identical inputs SHALL produce identical LifecycleVerdict objects (same state, score, reasons, and epitaph).

**Validates: Requirements 4.3**

### Property 2: Deprecated or Archived Never ALIVE or DORMANT

*For any* PackageSignals where deprecatedMessage is non-null OR repoStatus is "archived", the classifier SHALL never return state ALIVE or DORMANT.

**Validates: Requirements 1.1, 1.2**

### Property 3: Monotonic Staleness

*For any* PackageSignals with a given lastCommitAt date, moving that date earlier in time (making it more stale) SHALL never increase the score.

**Validates: Requirements 2.8**

### Property 4: Monotonic Risk

*For any* PackageSignals, adding an additional vulnerability to the vulns array SHALL never increase the score.

**Validates: Requirements 2.5, 2.6, 2.7**

### Property 5: ZOMBIE Implies DEAD Conditions

*For any* PackageSignals classified as ZOMBIE, the signals SHALL meet at least one DEAD criterion (deprecated, archived, disabled, or missing with stale publish) AND weeklyDownloads SHALL be at least 100,000.

**Validates: Requirements 1.5**

### Property 6: DORMANT Implies Zero Vulnerabilities

*For any* PackageSignals classified as DORMANT, the vulns array SHALL be empty (length 0).

**Validates: Requirements 1.8**

### Property 7: Score is Integer in Valid Range

*For any* PackageSignals, the classifier SHALL return a score that is an integer within the range [0, 100] inclusive.

**Validates: Requirements 2.9, 2.10, 2.11**

### Property 8: Every Verdict Has Reasons

*For any* PackageSignals, the classifier SHALL return a reasons array with at least one string, and an epitaph that is a non-empty string.

**Validates: Requirements 3.1, 3.9**

### Property 9: Input Immutability

*For any* PackageSignals object, calling the classifier SHALL not modify the original signals object (deep equality before and after).

**Validates: Requirements 4.5**

### Property 10: Null Handling

*For any* PackageSignals with null values for lastPublishAt, lastCommitAt, weeklyDownloads, repoUrl, or e18e, the classifier SHALL complete without error and return a valid LifecycleVerdict.

**Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6**

### Property 11: State Classification Priority Order

*For any* PackageSignals, the state classification SHALL follow priority: ZOMBIE overrides DEAD, DEAD excludes DYING/DORMANT/ALIVE, DYING excludes DORMANT/ALIVE, DORMANT excludes ALIVE.

**Validates: Requirements 1.1-1.9**

### Property 12: Specific State Conditions

*For any* PackageSignals meeting specific death conditions without ZOMBIE threshold, the state SHALL match the condition: deprecatedMessage non-null yields DEAD, repoStatus "archived" or "disabled" yields DEAD, unfixed vulnerabilities (hasFix = false) without DEAD/ZOMBIE conditions yields DYING.

**Validates: Requirements 1.1, 1.2, 1.3, 1.6**

### Property 13: Perfect Package Scores 100

*For any* PackageSignals with no deprecation, no repo issues (repoStatus="ok"), no vulnerabilities, recent lastCommitAt and lastPublishAt (within 1 year), the score SHALL be 100.

**Validates: Requirements 2.1**

### Property 14: Penalty Application

*For any* two PackageSignals instances that differ only in a single penalty-triggering field (all else equal), the instance with the penalty SHALL have a score lower by the expected amount (respecting the [0,100] clamp): deprecatedMessage (-60), repoStatus archived (-50), repoStatus missing (-40), critical unfixed vuln (-35), unfixed vuln (-25), fixed-unpatched vuln (-10).

**Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6, 2.7**

### Property 15: Reason Inclusion

*For any* PackageSignals with specific conditions, the reasons array SHALL include corresponding strings: deprecatedMessage non-null requires deprecation mention, repoStatus "archived" requires archived repository mention, unfixed vulnerabilities require mention with severity.

**Validates: Requirements 3.2, 3.3, 3.6**
