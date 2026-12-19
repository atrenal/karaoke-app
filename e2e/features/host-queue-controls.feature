@host
Feature: Host queue controls
  As the host
  I want to reorder the queue, tune the wait between songs and wrap the party up
  So that the night flows the way the room wants

  Scenario: A phone opens the host page, which still asks for the PIN
    Given "Alice" has joined the party
    When "Alice" opens the host link
    Then "Alice" is asked for the host PIN

  Scenario: The host plays a song next and drags another to the top
    Given "Alice" has joined the party
    And the host has unlocked the host page
    When "Alice" adds "Neon Nights" to the queue
    And "Alice" adds "Static Hearts" to the queue
    And "Alice" adds "Sing It Back" to the queue
    And "Alice" adds "Microphone Check" to the queue
    And "Alice" adds "Call and Response" to the queue
    And the host opens the "Queue" tab
    Then the host queue lists "Static Hearts, Sing It Back, Microphone Check, Call and Response"
    When the host plays "Call and Response" next
    Then the host queue lists "Call and Response, Static Hearts, Sing It Back, Microphone Check"
    When the host drags "Microphone Check" to the top
    Then the host queue lists "Microphone Check, Call and Response, Static Hearts, Sing It Back"

  Scenario: The host sees who's at the party and sets the wait between songs
    Given "Alice" has joined the party
    And "Bob" has joined the party
    And the host has unlocked the host page
    When "Alice" adds "Neon Nights" to the queue
    And "Alice" adds "Static Hearts" to the queue
    And the host opens the "Party" tab
    Then the guest list shows "Alice" with 1 song waiting
    And the guest list shows "Bob" with 0 songs waiting
    When the host sets the up next screen to "Skip"
    And the host reloads the host page
    And the host opens the "Party" tab
    Then the up next screen is set to "Skip"

  Scenario: The TV's host panel has the scrubber and the queue
    Given the TV is open
    And "Alice" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    And "Alice" adds "Static Hearts" to the queue
    And I press "h" on the TV
    And I unlock the TV's host controls
    Then the TV's host controls show the scrubber and "Static Hearts" waiting

  Scenario: The host ends the party
    Given "Alice" has joined the party
    And the host has unlocked the host page
    When "Alice" adds "Neon Nights" to the queue
    And the host opens the "Party" tab
    And the host ends the party with a new room code
    Then "Alice" sees that the party's over
    And the host page shows a new room code

  Scenario: The host turns on the soundboard and a guest plays a sound on the TV
    Given the TV is open
    And "Alice" has joined the party
    Then "Alice" has no soundboard
    Given the host has unlocked the host page
    When the host opens the "Party" tab
    And the host turns on the soundboard
    And "Alice" plays the "Air horn" sound
    Then the TV shows "Air horn" played by "Alice"

  Scenario: The host approves a guest's song before it's queued
    Given the TV is open
    And "Alice" has joined the party
    And the host has unlocked the host page
    When the host opens the "Queue" tab
    And the host turns on song approval
    And "Alice" asks for "Neon Nights"
    Then "Alice" sees "Neon Nights" waiting for approval
    When the host approves "Neon Nights"
    Then the TV shows "Neon Nights" coming up

  Scenario: The host announces something and calls last call
    Given the TV is open
    And "Alice" has joined the party
    And the host has unlocked the host page
    When the host opens the "Party" tab
    And the host announces "Pizza's here"
    Then the TV shows the announcement "Pizza's here"
    When the host closes the queue
    Then "Alice" sees that the queue is closed

  Scenario: The host disconnects a TV
    Given the TV is open
    And the host has unlocked the host page
    When the host opens the "TVs & hosts" tab
    And the host disconnects TV 1
    Then the TV says the host disconnected it
