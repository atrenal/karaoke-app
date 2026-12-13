@phone
Feature: My Songs
  As a returning singer
  I want the songs I queued kept on my phone, with favourites
  So that I can queue my go-to songs again quickly

  Background:
    Given I have joined the party as "Regular"

  Scenario: A queued song shows up in My Songs
    When I add "Neon Nights" to the queue
    And I open My Songs
    Then My Songs lists "Neon Nights" under "Recently added"

  Scenario: A favourite moves to the Favourites section
    When I add "Neon Nights" to the queue
    And I open My Songs
    And I mark "Neon Nights" as a favourite
    Then My Songs lists "Neon Nights" under "Favourites"

  Scenario: A song can be queued again from My Songs
    When I add "Neon Nights" to the queue
    And I open My Songs
    And I queue "Neon Nights" again from My Songs
    And I open the queue tab
    Then my queue lists "Neon Nights"
