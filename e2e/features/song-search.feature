@phone
Feature: Finding songs
  As a guest
  I want to browse artists and search the catalog
  So that I can find a song to sing

  Background:
    Given I have joined the party as "Searcher"

  Scenario: Artists are listed without searching
    Then I see the artists in the catalog

  Scenario: Opening an artist shows their songs, and back returns to the list
    When I open the artist "Soundcheck"
    Then I see the song "One Two One Two"
    When I go back to the artists
    Then I see the artists in the catalog

  Scenario: Search by song title
    When I search for "neon"
    Then the search results include "Neon Nights"

  Scenario: Search by artist
    When I search for "velvet static"
    Then the search results include "Static Hearts"

  Scenario: A search with no matches says so
    When I search for "zzzz"
    Then I see no search results

  Scenario: Adding a song confirms its place in the queue
    When I add "Neon Nights" and it is confirmed as number 1
