@must-fail @interactive
Feature: The steps of the interactive parts fail with a message that says what was found
  # Each scenario asserts something that is not true on the Blazor Web App of the test site: its last step must fail
  # with the message its description names, and a hint (tests/check-must-fail.js, MUST_FAIL_DIR=tests/blazor-must-fail).
  # The scenarios change nothing.

  Scenario: A page rendered on the server only is not interactive
    Fails with: The page at /weather has no interactive part: no element answers events of its own.
    Given I am on "/weather"
    Then the page should be interactive

  Scenario: An interactive page has interactive parts
    Fails with: The page at /counter has interactive parts:
    Given I am on "/counter"
    And the page should be interactive
    Then the page should have no interactive parts

  Scenario: A button of a form rendered on the server answers no clicks of its own
    Fails with: The "Send" button does not answer clicks of its own on /contact
    Given I am on "/contact"
    Then the "Send" button should be interactive

  Scenario: A button of an interactive part answers clicks of its own
    Fails with: The "Click me" button answers clicks of its own
    Given I am on "/counter"
    And the page should be interactive
    Then the "Click me" button should not be interactive

  Scenario: A page loaded in full is told apart from a page change of the app
    Fails with: The page was loaded in full 1 time(s) since it was noted
    Given I am on "/contact"
    And the page should have finished loading
    When I click "Open this page again with a full page load"
    Then the page should have changed without a full page load

  Scenario: A page change of the app is told apart from a full page load
    Fails with: The page was not loaded in full since it was noted
    Given I am on "/"
    And the page should have finished loading
    When I click "Weather"
    Then the page should have been loaded in full

  Scenario: Comparing needs a page noted first
    Fails with: No step noted the page before it changed
    Given I am on "/"
    Then the page should have changed without a full page load

  Scenario: A page sent in one piece does not stream
    Fails with: The app sent the page /counter in one piece
    Given I am on "/"
    Then the page "/counter" should stream its content

  Scenario: A page that streams is not sent in one piece
    Fails with: The app streams parts of the page /weather after sending it
    Given I am on "/"
    Then the page "/weather" should not stream its content

  Scenario: The placeholder of a streamed page is named as the page writes it
    Fails with: Before its content streams, the page /weather does not show "Please wait".
    Given I am on "/"
    Then the page "/weather" should show "Please wait" while its content streams

  Scenario: A page with a live connection does not show the reconnect dialog
    Fails with: The reconnect dialog of the page did not show.
    Given I am on "/counter"
    And the page should be interactive
    Then I should see the reconnect dialog

  Scenario: A page without parts on the server has no live connection to cut
    Fails with: The page at /weather has no interactive part
    Given I am on "/weather"
    When the live connection to the server drops

  Scenario: A page without an unhandled error shows no notice
    Fails with: The notice of an unhandled error did not show.
    Given I am on "/order"
    And the page should be interactive
    Then I should see the unhandled error notice

  Scenario: A field with a value the form accepts is not marked invalid
    Fails with: The "Name" field is not marked as invalid
    Given I am on "/order"
    And the page should be interactive
    When I fill in "Name" with "Ada"
    And I press "Place order"
    Then the "Name" field should be marked as invalid
