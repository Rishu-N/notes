---
name: dump-notes
description: Load the user's Dump notes (their one-page notes app with thoughts, ideas, shopping lists and to-dos) through the Dump connector, then work on whatever the user asks about them. Use when the user types /dump-notes, says "load my notes", "pull my dump", "what's in my notes", "my Work notes", or refers to ideas, lists or to-dos they wrote in Dump.
---

# Dump notes

The user keeps quick notes in Dump, a notes app that syncs across their phone and laptop. A connector named
"Dump" (a remote MCP server on their Cloudflare Worker) can read them. It has two read-only tools:

- `list_spaces`: the separate sets of notes ("spaces", one per passphrase), e.g. "My notes", "Work". The first is the default.
- `read_notes`: returns every line with its line number, point style (• dot, ☐ open tick box, ☑ ticked, "3." number) and
  `[bold, colour]` tags. Optional arguments: `space` (name or number), `section` (sections are split by line breaks; a number
  or text inside the section, e.g. "Shopping"), `query` (only lines containing this text).

## How to work

1. If the Dump tools aren't available, tell the user to add the connector: in Dump, tap the cloud → Sync settings… →
   Connect to Claude → Copy connector link, then in Claude: Settings → Connectors → Add custom connector, and paste it.
   Stop there.
2. Call `read_notes` (with `space` if the user named one, e.g. "Work"; call `list_spaces` first if unsure which).
3. If the user said what to focus on ("the scraper app idea", "what's left to buy"), use `section` or `query`, or read
   everything and pick out the relevant lines yourself. Refer to lines by their number so the user can find them.
4. Then do what they asked: summarise, plan, turn an idea into a spec, list open to-dos (☐), and so on.
   If they didn't say, give a short overview of the sections and ask what to focus on.

The tools are read-only. Claude can't change the notes; if the user wants edits, write the new text for them to paste in.
Notes are private: don't send them to other tools or services unless the user asks.
