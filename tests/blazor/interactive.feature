@blazor @interactive
Feature: The interactive parts and the page handling of a Blazor Web App
  # The template's Counter page (interactive) and Weather page (streamed), and two pages of the test site: /order, a
  # form that runs interactively, and /contact, a form rendered on the server only and sent without a full page load.

  @critical
  Scenario: A click on an interactive part counts once the part has started
    Given I am on "/counter"
    When I wait for the page to be interactive
    Then the "Click me" button should be interactive
    When I press "Click me"
    And I press "Click me"
    Then I should see "Current count: 2"

  Scenario: A page rendered on the server only has no interactive parts, and streams its content
    Given I am on "/weather"
    Then the page should have finished loading
    And the page should have no interactive parts
    And I should see "Summary"
    And the page "/weather" should stream its content
    And the page "/weather" should show "Loading..." while its content streams
    And the page "/counter" should not stream its content

  Scenario: The links of the app change the page without a full page load
    Given I am on "/"
    And the page should have finished loading
    When I click "Weather"
    Then the page should have changed without a full page load
    And I should see "Summary"
    When I click "Counter"
    Then the page should have changed without a full page load
    And the page should be interactive
    When I press "Click me"
    Then I should see "Current count: 1"

  # A refused form is checked in the browser from release 11 on, by the app after the post before it: the steps read
  # the messages the same way.
  Scenario: A form rendered on the server is checked, then sent without a full page load
    Given I am on "/contact"
    And the page should have finished loading
    And the "Send" button should not be interactive
    When I fill in "Name" with "Al"
    And I press "Send"
    Then the "Name" field should have the error "The field Name must be a string with a minimum length of 3 and a maximum length of 40."
    When I fill in "Name" with "Ada"
    And I fill in "Message" with "A message from the test suite."
    And I press "Send"
    Then the page should have changed without a full page load
    And I should see "Thank you, Ada. Your message was sent."
    When I click "Open this page again with a full page load"
    Then the page should have been loaded in full

  # When the form's code runs in the browser (release 11), sending it checks the fields a person changed; on the server
  # it checks them all. The scenario reads the messages of the fields it changed.
  Scenario: An interactive form checks its fields as they change, and is sent when they are valid
    Given I am on "/order"
    And the page should be interactive
    When I fill in "Name" with "Al"
    And I fill in "Quantity" with "12"
    And I press "Place order"
    Then the "Name" field should be marked as invalid
    And the "Name" field should have the error "The field Name must be a string with a minimum length of 3 and a maximum length of 40."
    And the "Quantity" field should have the error "The field Quantity must be between 1 and 10."
    And the form should show the error "The field Quantity must be between 1 and 10."
    # A field is checked when the cursor leaves it: its message goes and the button below moves, so the scenario
    # leaves the last field before it presses the button.
    When I fill in "Name" with "Ada"
    And I fill in "Quantity" with "3"
    And I press the key "Tab"
    And I select "Large" from "Size"
    Then the "Name" field should be marked as valid
    And the "Name" field should have no error
    And the "Quantity" field should have no error
    When I press "Place order"
    Then I should see "Order placed: 3 x Large for Ada."
    And I should not see the unhandled error notice

  @js-off
  Scenario: Code of an interactive part that fails shows the notice of an unhandled error
    Given I am on "/order"
    And the page should be interactive
    When I press "Break the page"
    Then I should see the unhandled error notice
    When I reload the page from the unhandled error notice
    Then the page should be interactive
    And I should not see the unhandled error notice
    When I press "Break the page"
    Then I should see the unhandled error notice
    When I dismiss the unhandled error notice
    Then I should not see the unhandled error notice

  @live-connection
  Scenario: The page shows the reconnect dialog while its live connection is lost, and keeps its state after
    Given I am on "/counter"
    And the page should be interactive
    When I press "Click me"
    Then I should see "Current count: 1"
    When the live connection to the server drops
    Then I should see the reconnect dialog
    And the page should be connected again
    When I press "Click me"
    Then I should see "Current count: 2"
