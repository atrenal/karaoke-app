@party
Feature: Singing together
  As guests sharing a party
  We want to see each other's songs as they're added
  And watch the party move from one song to the next

  Scenario: A song one guest adds shows for everyone
    Given "Alice" has joined the party
    And "Bob" has joined the party
    And the TV is open
    When "Alice" adds "Neon Nights" to the queue
    Then "Bob" sees "Neon Nights" on stage
    And the TV shows "Neon Nights" coming up

  Scenario: Waiting songs show for other guests
    Given "Alice" has joined the party
    And "Bob" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    And "Bob" adds "Static Hearts" to the queue
    Then "Alice" sees "Static Hearts" waiting

  Scenario: Skipping moves the party to the next song
    Given "Alice" has joined the party
    And "Bob" has joined the party
    And the TV is open
    When "Alice" adds "Neon Nights" to the queue
    And "Bob" adds "Static Hearts" to the queue
    Then the TV is playing "Neon Nights"
    When the host skips the song
    Then the TV is playing "Static Hearts"
    And "Alice" sees "Static Hearts" on stage

  Scenario: The TV shows the lobby when nothing is queued
    Given the TV is open
    Then the TV shows the lobby

  Scenario: A TV opened without the room code asks for it, then keeps it
    Given the TV is opened without its room code
    When the TV is given the room code
    Then the TV shows the lobby
    And the TV address keeps the room code

  Scenario: Guests cheer the singer and vote to skip
    Given the TV is open
    And "Alice" has joined the party
    And "Bob" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    Then the TV is playing "Neon Nights"
    And "Alice" can't vote to skip
    When "Bob" cheers "🔥"
    Then the TV shows a "🔥" cheer
    When "Bob" cheers "👏" from the full-screen cheer page
    Then the TV shows a "👏" cheer
    When "Bob" cheers "🔥" 15 times in a row
    Then the TV blows up into the hype blast
    When "Bob" votes to skip
    Then the TV counts a skip vote
