@tv
Feature: The TV
  As the party
  We want the TV to show how to join, who's up and the words
  So that everyone can follow along

  Background:
    Given the TV is open

  Scenario: The lobby shows how to join
    Then the TV shows the lobby
    And the TV lobby shows the room code and QR code
    And the TV is connected

  Scenario: Guests appear in the lobby
    Given "Alice" has joined the party
    Then the TV lobby lists "Alice"

  Scenario: A song gets a countdown, then lyrics and progress
    Given "Alice" has joined the party
    When "Alice" adds "Neon Nights" to the queue
    Then the TV shows "Neon Nights" coming up
    And the TV is playing "Neon Nights"
    And the TV shows the lyrics and progress
    And the TV playback time moves past "0:00"

  Scenario: A karaoke video shows the video area instead of lyrics
    Given "Alice" has joined the party
    When "Alice" adds "Hello World Tonight" to the queue
    Then the TV shows the video placeholder

  Scenario: H toggles the host controls
    When I press "h" on the TV
    Then the TV shows the host controls
    When I press "h" on the TV
    Then the TV hides the host controls
