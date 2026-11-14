# Requirements Document

## Introduction

The Lifecycle Classifier is a pure, deterministic function that analyzes package signals to determine a package's lifecycle state (ALIVE, DORMANT, DYING, DEAD, ZOMBIE), calculate a health score, generate human-readable reasons, and create a short epitaph for display. The classifier must be completely deterministic and never depend on external state or system time.

## Glossary

- **Classifier**: The pure function that evaluates package signals and returns a lifecycle verdict
- **PackageSignals**: Input data structure containing all information about a package (deprecation status, repository status, vulnerabilities, download counts, timestamps)
- **LifecycleVerdict**: Output structure containing state, score, reasons, and epitaph
- **LifecycleState**: One of five possible states: ALIVE, DORMANT, DYING, DEAD, ZOMBIE
- **Evaluation_Time**: The current date/time passed as a parameter for staleness calculations
- **STALE_DAYS**: Constant threshold of 730 days (2 years) for staleness determination
- **ZOMBIE_DOWNLOADS**: Constant threshold of 100,000 weekly downloads for zombie classification

## Requirements

### Requirement 1: State Classification

**User Story:** As a developer, I want packages classified into distinct lifecycle states, so that I can understand their maintenance status at a glance.

#### Acceptance Criteria

1. WHEN a package has a deprecatedMessage set, THEN THE Classifier SHALL return state DEAD
2. WHEN a package repoStatus is "archived", THEN THE Classifier SHALL return state DEAD
3. WHEN a package repoStatus is "disabled", THEN THE Classifier SHALL return state DEAD
4. WHEN a package repoStatus is "missing" AND lastPublishAt is older than STALE_DAYS before Evaluation_Time, THEN THE Classifier SHALL return state DEAD
5. WHEN a package meets DEAD criteria AND weeklyDownloads is greater than or equal to ZOMBIE_DOWNLOADS, THEN THE Classifier SHALL return state ZOMBIE instead of DEAD
6. WHEN a package has any vulnerability with hasFix equal to false, THEN THE Classifier SHALL return state DYING
7. WHEN a package has at least one vulnerability AND lastCommitAt is older than STALE_DAYS before Evaluation_Time, THEN THE Classifier SHALL return state DYING
8. WHEN a package lastPublishAt AND lastCommitAt are both older than STALE_DAYS before Evaluation_Time AND the package has zero vulnerabilities AND the package is not DEAD or ZOMBIE, THEN THE Classifier SHALL return state DORMANT
9. WHEN none of the DEAD, ZOMBIE, DYING, or DORMANT criteria are met, THEN THE Classifier SHALL return state ALIVE

### Requirement 2: Score Calculation

**User Story:** As a developer, I want a numerical health score for each package, so that I can prioritize which dependencies need attention.

#### Acceptance Criteria

1. THE Classifier SHALL start with a base score of 100 points
2. WHEN deprecatedMessage is set, THEN THE Classifier SHALL subtract 60 points from the score
3. WHEN repoStatus is "archived", THEN THE Classifier SHALL subtract 50 points from the score
4. WHEN repoStatus is "missing", THEN THE Classifier SHALL subtract 40 points from the score
5. WHEN a vulnerability with severity "CRITICAL" has hasFix equal to false, THEN THE Classifier SHALL subtract 35 points from the score for that vulnerability
6. WHEN a vulnerability with severity other than "CRITICAL" has hasFix equal to false, THEN THE Classifier SHALL subtract 25 points from the score for that vulnerability
7. WHEN a vulnerability has hasFix equal to true AND lastCommitAt is older than STALE_DAYS before Evaluation_Time, THEN THE Classifier SHALL subtract 10 points from the score for that vulnerability
8. WHEN lastCommitAt exists AND is between 1 and 5 years before Evaluation_Time, THEN THE Classifier SHALL subtract points linearly from 0 to 30 based on the age
9. WHEN the calculated score is less than 0, THEN THE Classifier SHALL clamp it to 0
10. WHEN the calculated score is greater than 100, THEN THE Classifier SHALL clamp it to 100
11. THE Classifier SHALL round down the final score to the nearest integer

### Requirement 3: Human-Readable Output

**User Story:** As a developer, I want clear explanations for why a package received its classification, so that I can understand the specific issues.

#### Acceptance Criteria

1. THE Classifier SHALL return a reasons array containing at least one human-readable string
2. WHEN deprecatedMessage is set, THEN THE Classifier SHALL include "Package is deprecated" in the reasons array
3. WHEN repoStatus is "archived", THEN THE Classifier SHALL include "Repository is archived" in the reasons array
4. WHEN repoStatus is "disabled", THEN THE Classifier SHALL include "Repository is disabled" in the reasons array
5. WHEN repoStatus is "missing", THEN THE Classifier SHALL include "Repository not found" in the reasons array
6. WHEN a vulnerability has hasFix equal to false, THEN THE Classifier SHALL include a reason describing the unfixed vulnerability with its severity
7. WHEN lastCommitAt is older than STALE_DAYS, THEN THE Classifier SHALL include a reason describing the staleness period
8. WHEN weeklyDownloads triggers ZOMBIE classification, THEN THE Classifier SHALL include a reason mentioning the high download count
9. THE Classifier SHALL return an epitaph string that is a short one-line summary suitable for display on a grave marker

### Requirement 4: Determinism and Purity

**User Story:** As a system architect, I want the classifier to be a pure function, so that it is testable, cacheable, and has no side effects.

#### Acceptance Criteria

1. THE Classifier SHALL accept PackageSignals and Evaluation_Time as explicit parameters
2. THE Classifier SHALL NOT call Date.now() or any other non-deterministic function
3. WHEN the Classifier is invoked multiple times with identical PackageSignals and Evaluation_Time, THEN THE Classifier SHALL return identical LifecycleVerdict objects
4. THE Classifier SHALL NOT perform any I/O operations
5. THE Classifier SHALL NOT mutate its input parameters
6. THE Classifier SHALL NOT maintain any internal state between invocations

### Requirement 5: Edge Case Handling

**User Story:** As a developer, I want the classifier to handle missing or null data gracefully, so that incomplete package signals don't cause failures.

#### Acceptance Criteria

1. WHEN lastPublishAt is null, THEN THE Classifier SHALL treat it as infinitely old for staleness calculations
2. WHEN lastCommitAt is null, THEN THE Classifier SHALL NOT apply staleness penalties for commit age
3. WHEN weeklyDownloads is null, THEN THE Classifier SHALL treat it as zero for ZOMBIE classification
4. WHEN repoUrl is null, THEN THE Classifier SHALL treat repoStatus appropriately based on the repoStatus field value
5. WHEN the vulns array is empty, THEN THE Classifier SHALL treat the package as having zero vulnerabilities
6. WHEN e18e is null, THEN THE Classifier SHALL proceed with classification without error

## Requirements Summary

The Lifecycle Classifier must implement six distinct classification rules evaluated in priority order, calculate a health score through a well-defined penalty system, generate clear human-readable explanations, remain completely deterministic and pure, and handle all edge cases of missing data gracefully.
