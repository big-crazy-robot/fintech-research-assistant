# Serena — code navigation and edits by symbol

Serena gives LSP-backed tools that work on symbols rather than raw text — more precise and cheaper than
reading or rewriting whole files. Use it for code; the server is declared in the repository's `.mcp.json`.

## Serena instead of the standard tools

| Task                              | Serena                                         | Instead of                             |
| --------------------------------- | ---------------------------------------------- | -------------------------------------- |
| A code file's API                 | `get_symbols_overview`                         | reading the whole file                 |
| Find a class, function or method  | `find_symbol`                                  | grepping for the name                  |
| Read one symbol's body            | `find_symbol` with `include_body=true`         | `Read` with an offset                  |
| Who references a symbol           | `find_referencing_symbols`                     | grepping for the name                  |
| Where an interface is implemented | `find_implementations`                         | grepping for the name                  |
| Where a symbol is defined         | `find_declaration`                             | grepping for the name                  |
| A file's type errors              | `get_diagnostics_for_file`                     | running the type-checker on everything |
| Edit a symbol's body              | `replace_symbol_body`                          | `Edit`                                 |
| Add code before or after a symbol | `insert_before_symbol` / `insert_after_symbol` | `Edit`                                 |
| Replace a passage in one file     | `replace_content`                              | `Edit`                                 |
| The same replacement across files | `replace_in_files`                             | many `Edit` calls                      |
| Rename across the codebase        | `rename_symbol`                                | many `Edit` calls                      |
| Delete unused code safely         | `safe_delete_symbol`                           | a manual `Edit`                        |

## What Serena does not do here

The server runs in Serena's `claude-code` context, which switches off `read_file`, `create_text_file`,
`list_dir`, `find_file`, `search_for_pattern` and `execute_shell_command` — calling them fails with "tool
not found", which is not Serena being broken. Search text with `Grep`, find files with `Glob`, list
directories and run commands with `Bash`, read whole non-code files with `Read`.

## When the standard tools are fine

- Non-code files: `.md`, `.yaml`, `.yml`, `.json`, `.toml`, `.txt`, `.gradle`, `.properties`, `.css`, `.xml`.
- Search, file discovery, directory listing, shell and git.
- One operation after Serena returned an error for it.
- Simple reads and small edits where they are faster — use judgement.

## Workflow

1. `get_symbols_overview` on a code file before reading it.
2. `find_symbol` with the body for the method you need, not the whole file.
3. Before editing, `find_referencing_symbols`, plus `Grep` for what is not a symbol (a string key, a route,
   a config name).
4. Edit with `replace_symbol_body`, `insert_*_symbol`, `rename_symbol` — never a raw `Edit` on a symbol body.

## When Serena is not there

No `mcp__serena__*` tool means the server did not start. Check in this order:

1. `uv --version` — the server needs uv.
2. `claude mcp get serena` — the scope must read "project config (shared via .mcp.json)"; a private entry
   added by hand outranks it (`claude mcp remove serena --scope local`).
3. `claude mcp list` — "Pending approval" means this clone's trust dialog was never accepted: run `claude`
   in the repository root once and accept it. The first start downloads about 150 MB, which is why
   `MCP_TIMEOUT` is raised in `.claude/settings.json`.

Say that Serena is missing — never switch silently to `Read` / `Edit` for code.

## Checklist

- [ ] Code explored and edited through Serena's symbol tools.
- [ ] Search, discovery, listing and shell through Grep, Glob, Read and Bash.
- [ ] References checked before a rename or a body replacement.
- [ ] A missing Serena reported, not worked around.
