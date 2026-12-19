# freeshow-mcp

An [MCP](https://modelcontextprotocol.io) server for [FreeShow](https://freeshow.app), the free, open-source presentation software used by many churches.
It lets Claude (or any MCP client) build presentations and run a live show:

- **Authoring:** "Create a show for *Amazing Grace* from these lyrics, put the chorus after every verse, and add it to Sunday's project after the welcome slide."
- **Show control:** "Go to the second verse", "Show John 3:16", "Start the 5-minute countdown", "Clear the background and play the walk-in loop."

FreeShow and this server run on your own computer; nothing goes through a cloud service other than your AI client.

> Not affiliated with FreeShow or ChurchApps. FreeShow's API is the same one used by Bitfocus Companion and is documented at [freeshow.app/api](https://freeshow.app/api).

## 1. Turn on FreeShow's API

In FreeShow open **Settings → Connection** and turn on **API**. Note the port (default **5505**) and, if you like, set a password.
FreeShow then listens for WebSocket/OSC on that port and for REST on the port + 1 (5506), which this server uses.

## 2. Add the server to your AI client

You need [Node.js](https://nodejs.org) 20 or newer, except for the Claude Desktop extension, which brings its own.

### Claude Desktop: one-click extension

Download `freeshow-mcp-<version>.mcpb` from the [Releases](https://github.com/ssalinas/freeshow-mcp/releases) page and double-click it (or drag it onto Claude Desktop's **Settings → Extensions**). Fill in the host, port and password if you changed them.

### Claude Desktop: from the command line

```bash
npx -y freeshow-mcp setup --client claude-desktop --write
```

This adds a `freeshow` entry to `claude_desktop_config.json` (a backup is kept as `.bak`). Restart Claude Desktop. Add `--password ...`, `--host ...` or `--port ...` if needed.

### Claude Code

```bash
claude mcp add freeshow --scope user -- npx -y freeshow-mcp
```

### Cursor, VS Code, Windsurf and others

`npx -y freeshow-mcp setup --client cursor` (or `vscode`, `windsurf`) prints the snippet for that client; `--write` installs it for Cursor and Windsurf. The generic form is:

```json
{
  "mcpServers": {
    "freeshow": {
      "command": "npx",
      "args": ["-y", "freeshow-mcp"],
      "env": { "FREESHOW_PASSWORD": "only-if-you-set-one" }
    }
  }
}
```

On Windows, GUI apps may need `"command": "cmd", "args": ["/c", "npx", "-y", "freeshow-mcp"]`; `setup` does this for you.

### Check the connection

```bash
npx -y freeshow-mcp check
```

```
Connecting to FreeShow at http://127.0.0.1:5506/ ...
OK: FreeShow answered. 214 shows, 31 projects.
```

## Toolsets: one server or two

Tools come in groups. By default you get **authoring** and **control** together. You can instead register two servers, so you can, say, give a planning assistant authoring only, and keep live control in a separate, deliberately enabled server:

```json
{
  "mcpServers": {
    "freeshow-authoring": { "command": "npx", "args": ["-y", "freeshow-mcp"], "env": { "FREESHOW_TOOLSETS": "authoring" } },
    "freeshow-control":   { "command": "npx", "args": ["-y", "freeshow-mcp"], "env": { "FREESHOW_TOOLSETS": "control" } }
  }
}
```

| Toolset | Tools |
| --- | --- |
| *(always)* | `list_shows`, `get_show`, `list_projects`, `get_project`, `get_slide_image` |
| **authoring** | `list_categories`, `get_show_text`, `create_show`, `update_show_text`, `delete_show`, `set_active_layout`, `add_group_to_layout`, `move_group`, `set_slide_disabled`, `transpose_show`, `apply_template`, `create_project`, `rename_project`, `delete_project`, `add_to_project`, `remove_project_item` |
| **control** | `get_live_status`, `next_slide`, `previous_slide`, `go_to_slide`, `go_to_group`, `start_show`, `open_show`, `open_project`, `select_project_item`, `start_project_item`, `clear_output`, `restore_output`, `show_overlay`, `show_scripture`, `scripture_navigate`, `play_media`, `media_control`, `audio_control`, `set_volume`, `list_playlists`, `playlist_control`, `list_timers`, `timer_control`, `list_variables`, `set_variable`, `list_actions`, `run_action`, `output_control`, `set_transition`, `set_output_style` |
| **advanced** (opt-in) | `run_freeshow_action` (any API action: OBS, Spotify, streaming, recording, cameras, NDI, emitters…), `replace_show_data` (overwrite a show's full JSON) |

Every tool is annotated as read-only, live (changes the output), write, or destructive, so clients can ask before running the risky ones.

## Configuration

Every option can be an environment variable (for MCP client configs) or a command-line flag.

| Variable | Flag | Default | |
| --- | --- | --- | --- |
| `FREESHOW_HOST` | `--host` | `127.0.0.1` | Computer running FreeShow. Use its LAN IP to control FreeShow on another machine. |
| `FREESHOW_PORT` | `--port` | `5505` | The API port shown in FreeShow. REST is this + 1. |
| `FREESHOW_REST_PORT` | `--rest-port` | port + 1 | Override the REST port. |
| `FREESHOW_PASSWORD` | `--password` | none | The API password, if set. |
| `FREESHOW_TOOLSETS` | `--toolsets` | `authoring,control` | Any of `authoring`, `control`, `advanced`, or `all`. |
| `FREESHOW_TIMEOUT_MS` | `--timeout` | `15000` | How long to wait for FreeShow. |

## Writing shows

`create_show` and `update_show_text` use FreeShow's plain-text format (also available to clients as the resource `freeshow://docs/show-text-format`):

```text
Title: Example Song
Artist: Example Artist
CCLI: 1234567

[Verse 1]
First line
Second line

Third line
Fourth line

[Chorus]
Chorus line one
Chorus line two
x2
```

Blank lines split slides, `[Group]` lines start groups, `x2` repeats a slide, and `Key: value` lines at the top become metadata.

## Things to know

- **Numbers are 1-based.** Slide numbers, project positions and overlay positions start at 1, matching FreeShow's API. `get_show` lists each slide's number.
- **Live tools act immediately** on what your audience sees. The server tells the model to confirm on-screen changes the user didn't clearly ask for, and to check `get_live_status` afterwards. Locking the output in FreeShow makes most live tools do nothing.
- **Files are paths on the FreeShow computer.** `play_media`, `audio_control` and media items in `add_to_project` take absolute paths that FreeShow can open.
- **Gaps in FreeShow's API:** it cannot list templates, overlays, styles, stage layouts or media folders, and it doesn't push events. Tools that need such ids say so; ask the user for names or ids, or read them off an existing show with `get_show` (`raw: true`).
- **Remote control over a network:** FreeShow's API has no TLS. Set a password and only expose it on a trusted network.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Could not reach FreeShow … (ECONNREFUSED)` | FreeShow isn't running, the API is off, or the port differs. Run `npx -y freeshow-mcp check --port <port>`. |
| `401 Unauthorized` | Set `FREESHOW_PASSWORD` to the password in FreeShow's API settings. |
| Works locally, not from another computer | Use the FreeShow computer's IP for `FREESHOW_HOST` and allow port 5506 through its firewall. |
| A live tool "succeeds" but nothing changes | The output is locked, or nothing suitable is open (e.g. `next_slide` with no show live). Check `get_live_status`. |

## Development

```bash
git clone https://github.com/ssalinas/freeshow-mcp
cd freeshow-mcp
npm install        # also builds
npm test           # unit + protocol tests against a mock FreeShow
npm run inspect    # try the tools in the MCP Inspector
npm run pack:mcpb  # build the Claude Desktop extension
```

To run your local build from an MCP client, point it at `node /path/to/freeshow-mcp/dist/index.js`.

The code is small:

- `src/client.ts`: the REST client (`POST /` with `{ action, ...params }`; only `get_*` actions return data).
- `src/tools/*.ts`: one file per toolset; `shared.ts` holds tools every toolset gets.
- `src/format.ts`: turns FreeShow's large show and project JSON into compact summaries.
- `test/mockFreeShow.ts`: a fake FreeShow that copies the real API's wire behaviour.

FreeShow's API actions are defined in [`src/frontend/components/actions/api.ts`](https://github.com/ChurchApps/FreeShow/blob/main/src/frontend/components/actions/api.ts) in the FreeShow repository; that file is the best reference when adding tools.

## License

MIT
