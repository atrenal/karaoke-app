@phone
Feature: Joining the party
  As a guest
  I want to join the party from my phone with a name and the room code
  So that I can queue songs

  Scenario: The join form is shown on first visit
    Given I open the phone page without a session
    Then I see the join form
    And the join button is disabled

  Scenario: The TV's link fills in the room code
    Given I open the join link from the TV
    Then I see the join form
    And the room code is filled in

  Scenario: A wrong room code is refused
    Given I open the phone page without a session
    When I join as "Lost" with the room code "ZZZZ"
    Then I see the join error "room"

  Scenario: Joining shows who I am
    Given I have joined the party as "KaraokeKing"
    Then I am connected as "KaraokeKing"

  Scenario: A reload keeps me in the party
    Given I have joined the party as "ReturningUser"
    When I reload the page
    Then I am still in the party
    And I am connected as "ReturningUser"

  Scenario: I can change my name and icon
    Given I have joined the party as "Shy"
    When I change my profile to "Bold" with the icon "🦊"
    Then I am connected as "Bold" with the icon "🦊"
    When I reload the page
    Then I am connected as "Bold" with the icon "🦊"
