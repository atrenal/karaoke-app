@playback
Feature: A song from start to finish
  As the party
  We want a song to play to its end, get a score, and hand over to the next one
  So that the night runs by itself

  Scenario: A short song plays to the end, is scored, and the TV returns to the lobby
    Given the TV is open
    And "Singer" has joined the party
    When "Singer" adds "One Two One Two" to the queue
    Then the TV is playing "One Two One Two"
    And the TV shows the lyrics and progress
    And the TV shows the score
    And the TV shows the lobby

  Scenario: After the score, the next song comes up
    Given the TV is open
    And "Singer" has joined the party
    And "Friend" has joined the party
    And the host has unlocked the host page
    When "Singer" adds "Neon Nights" to the queue
    And "Friend" adds "Static Hearts" to the queue
    Then the TV is playing "Neon Nights"
    When the host seeks to the end of the song
    Then the TV shows the score
    And the TV shows "Static Hearts" coming up
    And the TV is playing "Static Hearts"
