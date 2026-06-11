# Notion Sync

Implement syncing between a Notion DB and Ghost:

1. Find posts in Notion DB in "Draft" state
2. If Notion DB entry has a "Ghost ID" column, use this to associate with Ghost API
3. If no Ghost ID, create a new entry in Ghost using Ghost API
4. Check the modified date/time of Ghost and Notion; update the older entry
