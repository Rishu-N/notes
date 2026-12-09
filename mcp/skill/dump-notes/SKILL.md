---
name: dump-notes
description: Read and add to the user's Dump notes (their one-page notes app with thoughts, ideas, shopping lists and to-dos) through the Dump connector. Use when the user types /dump-notes, says "load my notes", "pull my dump", "what's in my notes", "add this to my notes", "put milk on my shopping list", "what passphrases have I used", or refers to ideas, lists or to-dos they wrote in Dump.
---

# Dump notes

The user keeps quick notes in Dump, a notes app that syncs across their phone and laptop. A connector named
"Dump" (a remote MCP server on their Cloudflare Worker) can read and add to them. Its tools:

- `list_spaces`: the separate sets of notes ("spaces", one per passphrase), e.g. "My notes", "Work". The first is the default.
- `read_notes`: by default returns the notes of ALL spaces, each under its own header, with line numbers, point style
  (• dot, ☐ open tick box, ☑ ticked, "3." number) and `[bold, colour]` tags. Optional arguments to narrow it: `space`
  (one space by name or number), `section` (sections are split by line breaks; a number or text inside it, e.g. "Shopping"),
  `query` (only lines containing this text).
- `add_note`: adds lines. Needs `passphrase` (which also decides which notes are written to) and `text` (one line per
  line); optional `kind` (plain, bullet, check, number) and `section` (add at the end of the section containing this text).
- `list_passphrases`: PRIVILEGED. Lists every passphrase the user has used. Needs the vault `secret_key` (starts with `dvk1_`).

## How to work

1. If the Dump tools aren't available, tell the user to add the connector: in Dump, tap the cloud → Sync settings… →
   Connect to Claude → Copy connector link, then in Claude: Settings → Connectors → Add custom connector, and paste it.
   Stop there.
2. Call `read_notes` with no arguments to load every space. Only pass `space` if the user clearly limited it
   ("my Work notes").
3. Use the user's prompt to narrow down: pick out the relevant space, section and lines yourself (or re-call with
   `section`/`query` for a big set of notes). Refer to lines as space + line number, e.g. "Work, line 12".
4. Then do what they asked: summarise, plan, turn an idea into a spec, list open to-dos (☐), and so on.
   If they didn't say, give a short overview of the sections and ask what to focus on.

## Adding notes
- Before calling `add_note`, ALWAYS ask the user to type the passphrase for the notes to add to, even if it appeared
  earlier. Never guess it, read it from the notes, or get it from `list_passphrases` on your own.
- Show what you'll add (text, point style, section) in the same message, then call the tool once they reply with it.
- `add_note` can only add lines. To change or delete existing lines, write the new text for the user to edit in the app.

## Passphrase vault
- Only call `list_passphrases` when the user asks to see or recover their passphrases, with the secret key they give you.
  The key is in `~/.dump/vault-secret-key.txt` on their laptop; you may tell them where it is, but don't read it yourself.
- Show the passphrases only in your reply. Don't save them to files, memory or other tools.
Notes are private: don't send them to other tools or services unless the user asks.
