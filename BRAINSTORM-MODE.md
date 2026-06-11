# Brainstorm Action

## Mode "outline"

In this mode:

1. Fetch list of Notion databse entries in the given status "Outline"
2. Filter the list by only entries that have some content in the page
3. Use Claude's API to draft an outine (numbered list)
4. Save the outline to the Notion database page body
5. Update the status to "Brainstorm"

IMPORTANT: the outline should be divergently creative; list everal different directions or paths the writing could take; do not constrain the outline to a single focus, but rather present a series of options

## Mode "brainstorm"

1. Fetch list of Notion databse entries in the given status "Brainstorm"
2. Filter the list by only entries that have some content in the page
3. Verify that a story outline exists (numbered list); if not, warn and ignore the item
4. Using the outline, draft content section-by-section (one section at a time); save the content for each section update
5. Update the status to "Draft"
