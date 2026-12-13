@phone
Feature: My place in the queue
  As a guest
  I want to see the queue and take my songs out of it
  So that I know when I'm up

  Background:
    Given I have joined the party as "Queuer"

  Scenario: The queue starts empty
    When I open the queue tab
    Then my queue is empty

  Scenario: My first song goes on stage and the next one waits
    When I add "Neon Nights" to the queue
    And I add "Static Hearts" to the queue
    And I open the queue tab
    Then I see "Neon Nights" on stage
    And my queue lists "Static Hearts"

  Scenario: I can remove a song that is waiting
    When I add "Neon Nights" to the queue
    And I add "Static Hearts" to the queue
    And I open the queue tab
    And I remove "Static Hearts" from the queue
    Then my queue no longer lists "Static Hearts"
