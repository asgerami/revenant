# Implementation Plan: Lifecycle Classifier

## Overview

Implement the lifecycle classifier as a pure, deterministic TypeScript function in `packages/core/src/classifier/`. The implementation follows a pipeline architecture: state classification → score calculation → reason/epitaph generation. Extensive property-based testing with fast-check will verify all 15 correctness properties derived from the blueprint requirements.

## Tasks

- [x] 1. Create classifier module structure and constants
  - Create `packages/core/src/classifier/` directory
  - Create `index.ts` with module exports
  - Define all constants (STALE_DAYS, ZOMBIE_DOWNLOADS, penalties)
  - Create `helpers.ts` with utility functions (`daysSince`, `isStale`)
  - _Requirements: 4.1, 4.2_

- [x]* 1.1 Write unit tests for helper functions
  - Test `daysSince` with various date combinations
  - Test `isStale` with boundary conditions
  - _Requirements: 4.3, 5.1, 5.2_

- [x] 2. Implement state classification logic
  - [x] 2.1 Implement `classifyState` function with priority-ordered rules
    - Implement DEAD detection (deprecated, archived, disabled, missing+stale)
    - Implement ZOMBIE override (DEAD + high downloads)
    - Implement DYING detection (unfixed vulns, vulns+stale)
    - Implement DORMANT detection (stale+no-vulns)
    - Implement ALIVE as default case
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9_

  - [x]* 2.2 Write property test for determinism (Property 1)
    - **Property 1: Determinism**
    - **Validates: Requirements 4.3**

  - [x]* 2.3 Write property test for deprecated/archived never ALIVE/DORMANT (Property 2)
    - **Property 2: Deprecated or Archived Never ALIVE or DORMANT**
    - **Validates: Requirements 1.1, 1.2**

  - [x]* 2.4 Write property test for ZOMBIE implies DEAD conditions (Property 5)
    - **Property 5: ZOMBIE Implies DEAD Conditions**
    - **Validates: Requirements 1.5**

  - [x]* 2.5 Write property test for DORMANT implies zero vulnerabilities (Property 6)
    - **Property 6: DORMANT Implies Zero Vulnerabilities**
    - **Validates: Requirements 1.8**

  - [ ]* 2.6 Write property test for state classification priority order (Property 11)
    - **Property 11: State Classification Priority Order**
    - **Validates: Requirements 1.1-1.9**

  - [ ]* 2.7 Write property test for specific state conditions (Property 12)
    - **Property 12: Specific State Conditions**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.6**

  - [ ]* 2.8 Write unit tests for state classification edge cases
    - Test exact STALE_DAYS boundary
    - Test exact ZOMBIE_DOWNLOADS boundary
    - Test null handling in state classification
    - _Requirements: 5.1, 5.2, 5.3_

- [x] 3. Checkpoint - Verify state classification tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 4. Implement score calculation logic
  - [x] 4.1 Implement `calculateScore` function with penalty system
    - Start with base score 100
    - Apply deprecation penalty (-60)
    - Apply repository status penalties (archived -50, missing -40)
    - Apply vulnerability penalties (critical unfixed -35, unfixed -25, fixed-unpatched -10)
    - Implement linear staleness penalty calculation (0 to -30 over 1-5 years)
    - Clamp to [0, 100] and round down with Math.floor
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11_

  - [x]* 4.2 Write property test for monotonic staleness (Property 3)
    - **Property 3: Monotonic Staleness**
    - **Validates: Requirements 2.8**

  - [x]* 4.3 Write property test for monotonic risk (Property 4)
    - **Property 4: Monotonic Risk**
    - **Validates: Requirements 2.5, 2.6, 2.7**

  - [x]* 4.4 Write property test for score is integer in valid range (Property 7)
    - **Property 7: Score is Integer in Valid Range**
    - **Validates: Requirements 2.9, 2.10, 2.11**

  - [ ]* 4.5 Write property test for perfect package scores 100 (Property 13)
    - **Property 13: Perfect Package Scores 100**
    - **Validates: Requirements 2.1**

  - [ ]* 4.6 Write property test for penalty application (Property 14)
    - **Property 14: Penalty Application**
    - **Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6, 2.7**

  - [ ]* 4.7 Write unit tests for score calculation
    - Test each individual penalty in isolation
    - Test linear staleness calculation at 1, 3, and 5 years
    - Test score clamping (minimum 0, round down)
    - Test combined penalties
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11_

- [x] 5. Checkpoint - Verify score calculation tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Implement reason generation logic
  - [x] 6.1 Implement `generateReasons` function
    - Add reason for deprecation
    - Add reason for archived/disabled/missing repository
    - Add reason for unfixed vulnerabilities (with count and severity)
    - Add reason for fixed-but-unpatched vulnerabilities
    - Add reason for stale commits
    - Add reason for stale publish
    - Add reason for high downloads (ZOMBIE case)
    - Ensure at least one reason is always returned
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [x]* 6.2 Write property test for every verdict has reasons (Property 8)
    - **Property 8: Every Verdict Has Reasons**
    - **Validates: Requirements 3.1, 3.9**

  - [ ]* 6.3 Write property test for reason inclusion (Property 15)
    - **Property 15: Reason Inclusion**
    - **Validates: Requirements 3.2, 3.3, 3.6**

  - [ ]* 6.4 Write unit tests for reason generation
    - Test specific reason strings for each condition
    - Test reason formatting (counts, severity levels)
    - Test multiple reasons generated simultaneously
    - _Requirements: 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

- [x] 7. Implement epitaph generation logic
  - [x] 7.1 Implement `generateEpitaph` function
    - Priority 1: Deprecation message (timeframe or first 50 chars)
    - Priority 2: Archived repository
    - Priority 3: Critical vulnerabilities
    - Priority 4: Other vulnerabilities
    - Priority 5: Stale commits
    - Priority 6 (ZOMBIE): "Dead but heavily used"
    - Default: "Stable and maintained" or "Old but stable"
    - _Requirements: 3.9_

  - [ ]* 7.2 Write unit tests for epitaph generation
    - Test epitaph for each state (DEAD, ZOMBIE, DYING, DORMANT, ALIVE)
    - Test priority ordering (deprecation > archived > vulns)
    - Test epitaph length and formatting
    - _Requirements: 3.9_

- [x] 8. Implement main classify function and wire components
  - [x] 8.1 Implement `classify` function orchestrating the pipeline
    - Accept PackageSignals and Date parameters
    - Call `classifyState` to get state
    - Call `calculateScore` to get score
    - Call `generateReasons` to get reasons
    - Call `generateEpitaph` to get epitaph
    - Return LifecycleVerdict object
    - Never call Date.now() internally
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [ ]* 8.2 Write property test for input immutability (Property 9)
    - **Property 9: Input Immutability**
    - **Validates: Requirements 4.5**

  - [ ]* 8.3 Write property test for null handling (Property 10)
    - **Property 10: Null Handling**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 5.6**

  - [ ]* 8.4 Write integration tests for complete classification
    - Test end-to-end with realistic PackageSignals examples
    - Test known packages (lodash, left-pad, deprecated packages)
    - Test all five lifecycle states with real-world-like data
    - _Requirements: 1.1-1.9, 2.1-2.11, 3.1-3.9, 4.1-4.6, 5.1-5.6_

- [x] 9. Final checkpoint - Ensure all tests pass
  - Run full test suite with `pnpm test` in packages/core
  - Verify all 15 properties pass with 100+ iterations each
  - Ensure all unit tests pass
  - Ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional test tasks and can be skipped for faster MVP
- All property-based tests use fast-check with minimum 100 iterations
- Each property test is tagged with its property number and validates specific requirements
- The classifier must remain pure (no Date.now(), no I/O, no mutations)
- Helper functions are tested separately before being used in main logic
- State classification is implemented first to establish the foundation
- Score calculation builds on state classification
- Reason and epitaph generation use both state and signals
- Final integration ensures the complete pipeline works correctly

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "2.5", "2.6", "2.7", "2.8"] },
    { "id": 3, "tasks": ["4.1"] },
    { "id": 4, "tasks": ["4.2", "4.3", "4.4", "4.5", "4.6", "4.7"] },
    { "id": 5, "tasks": ["6.1", "7.1"] },
    { "id": 6, "tasks": ["6.2", "6.3", "6.4", "7.2"] },
    { "id": 7, "tasks": ["8.1"] },
    { "id": 8, "tasks": ["8.2", "8.3", "8.4"] }
  ]
}
```
