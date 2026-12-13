@tv @host
Feature: Host controls on the TV
  As the host standing at the TV
  I want to press H and control playback there
  So that I don't need my phone

  Scenario: The TV's host controls need the PIN, then pause the song
    Given the TV is open
    And "Alice" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    Then the TV is playing "Neon Nights"
    When I press "h" on the TV
    Then the TV shows the host controls
    When I unlock the TV's host controls
    And I press pause in the TV's host controls
    Then the TV shows the song as paused
