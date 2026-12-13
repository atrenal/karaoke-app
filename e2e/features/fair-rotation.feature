@party
Feature: Taking turns
  As guests sharing a party
  We want a fair queue that doesn't reshuffle songs we've already seen
  So that no one hogs the microphone and nobody is surprised

  Scenario: In a small party, songs play in the order they were added
    Given "Alice" has joined the party
    And "Bob" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    And "Alice" adds "Static Hearts" to the queue
    And "Bob" adds "Sing It Back" to the queue
    Then "Bob" sees "Neon Nights" on stage
    And "Bob" sees the waiting songs by "Alice, Bob"

  Scenario: There's no limit on how many songs a singer queues
    Given "Alice" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    And "Alice" adds "Static Hearts" to the queue
    And "Alice" adds "Sing It Back" to the queue
    And "Alice" adds "Continue?" to the queue
    Then "Alice" sees "Continue?" waiting
