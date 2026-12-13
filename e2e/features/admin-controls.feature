@host
Feature: Host page
  As the host
  I want a PIN-protected page to run the party
  So that I can keep the night on track

  Scenario: The host page asks for the PIN
    Given the host page is open
    Then the host page asks for the host PIN

  Scenario: A wrong PIN is refused
    Given the host page is open
    When the host enters the PIN "0000"
    Then the host page shows the PIN error "PIN"

  Scenario: The right PIN opens the host controls
    Given the host page is open
    When the host enters the right PIN
    Then the host page shows its tabs

  Scenario: The party tab shows the room
    Given the host has unlocked the host page
    When the host opens the "Party" tab
    Then the party status shows the room code and 0 songs waiting

  Scenario: The host reorders and removes waiting songs
    Given "Alice" has joined the party
    And "Bob" has joined the party
    And the host has unlocked the host page
    When "Alice" adds "Neon Nights" to the queue
    And "Alice" adds "Static Hearts" to the queue
    And "Bob" adds "Sing It Back" to the queue
    And the host opens the "Queue" tab
    Then the host queue lists "Static Hearts, Sing It Back"
    When the host moves "Sing It Back" up
    Then the host queue lists "Sing It Back, Static Hearts"
    When the host moves "Sing It Back" down
    Then the host queue lists "Static Hearts, Sing It Back"
    When the host removes "Static Hearts"
    Then the host queue lists "Sing It Back"
