@host
Feature: Host playback controls
  As the host
  I want play, pause, seek, skip, stop and volume to reach the TV and phones
  So that everyone sees the same thing

  Background:
    Given the TV is open
    And "Alice" has joined the party
    And the host has unlocked the host page

  Scenario: Pause and play reach the TV and the phones
    When "Alice" adds "Neon Nights" to the queue
    Then the host page shows "Neon Nights" as "Playing"
    When the host presses pause
    Then the host page shows "Paused"
    And the TV shows the song as paused
    And "Alice" sees the song paused
    When the host presses play
    Then the host page shows "Playing"
    And the TV shows the song as playing

  Scenario: Seeking moves the TV
    When "Alice" adds "Neon Nights" to the queue
    Then the host page shows "Neon Nights" as "Playing"
    When the host seeks to "2:00"
    Then the TV playback time is at least "2:00"

  Scenario: Skip goes to the next song
    Given "Bob" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    And "Bob" adds "Static Hearts" to the queue
    Then the host page shows "Neon Nights" as "Playing"
    When the host presses skip
    Then the TV shows "Static Hearts" coming up

  Scenario: Stop holds the party, and play starts again
    When "Alice" adds "Neon Nights" to the queue
    Then the host page shows "Neon Nights" as "Playing"
    When the host presses stop
    Then the host page shows "Stopped"
    And the TV shows the stopped screen
    When the host presses play
    Then the TV shows "Neon Nights" coming up

  Scenario: Volume and mute are kept by the server
    When the host turns the volume down to half
    And the host presses mute
    Then the host page shows the volume at half
    And the host page shows the TV as muted
