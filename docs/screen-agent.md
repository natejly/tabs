# Screen agent on Bot computers

A typed task ("open example.com and read the title") handed to a screen agent that works on a Bot's own computer: the Linux desktop in that Bot's container, never the computer the server runs on. No voice. The owner types `/screenagent <task>` in a Bot's chat on any client; a Bot can call the `screenagent_run` tool. The code is the `screenagent` plugin (`packages/server/src/plugins/screenagent/`, desktop card in `packages/desktop/src/renderer/src/plugins/screenagent/`).

It is off until the owner turns on **Settings > Labs > Screen agent**. With the switch off there is no tool and no prompt text, `/screenagent` is not offered (typed, it is an ordinary message), and the API refuses. Turning it off ends the runs that are going. The one switch is enough: every Bot has the plugin, and the owner can take a single Bot off it in that Bot's plugins. A Bot without a computer is not offered the tool and has no prompt text about it.

## How a run works

1. The first look is the `computer` tool's own screenshot, which also lists the elements on the screen.
2. The planner model gets the screenshot, the task, what its last commands did, and the element list. It answers with command lines only (`click X Y`, `press #N`, `type "text"`, `done "summary"`).
3. Each line runs the moment its newline arrives, as one call of the `computer` tool. After at most six commands, or a line that was refused, the loop looks again.
   - Every action numbers the elements anew, so `#N` runs only while it still means the control the planner read: same role and name, and one of a kind (of several "Delete" buttons, one per reply). Otherwise the rest of that reply is dropped and the planner gets the new list. The name goes along as the tool's `label`, and the approval cards of a run show what the element is called.
   - A line runs whole or not at all. Quoted text is never cut at a quote inside it: curly quotes inside straight ones are text, and a line to type whose end cannot be told is refused. In text to type only `\n`, `\t`, `\\` and the escaped quote mark it is in are read; any other backslash refuses the line, because it could be meant either way (`rm old\ report.txt`). So does a word the action would not carry out (`press #3 twice`) and a missing key (`press ctrl+`); `press ctrl++` is Ctrl and plus. The planner reads why and writes it again.
   - The list always belongs to the screenshot beside it. After a reply that waited, zoomed or did nothing, and whenever the picture changed since the last list (a page that finished loading), the elements are listed again, before planning and before an element is pressed.
4. `done` is checked once against the screen when the run changed something. If the check says no, the planner gets one more try; if it insists, the report says the screen did not confirm it. A reply with only `say` ends the run as "Needs you".

One run is one tool call inside a turn of the Bot. `/screenagent <task>` is the owner's message in the Bot's chat: the plugin's `turnRoute` hook keeps the task as typed and tells the Bot to call `screenagent_run`, and the tool runs the owner's text whatever the model passed. Only that message's own turn can start it. Sent while the Bot is working, the command is an ordinary message: the Bot is not told to start a run, and it may carry the command out itself with the `computer` tool. A run it starts in the turn that reads the command, whatever started that turn (the owner's reaction to a message, for example), is the owner's when the Bot repeats the command word for word. Other words run nothing at first: the Bot is asked whether the command still stands. The same goes for a turn that was told to start a run, once the owner has written something after the command, because that may correct it or take it back, and for a turn that has read several commands. Other words run only when the Bot sends the same ones again in a later reply, so once it has read the question; they are then a task of the Bot's own, and the run is listed as the Bot's. Each task is asked about once, and once more after another message of the owner's: a question about one task does not answer for the next, and several calls in one reply are all asked about. Once the newest has run, a call with other words is a task of the Bot's own as well, from the Bot's next reply on: in the same reply it was written before the Bot could read what that run did. A command sent as a request of its own beside a running turn (`parallel` in `POST /api/sendPrompt`) belongs to that request only. Text from another Bot, a plugin or a webhook is never read as the command. This keeps every action inside the kernel's pipeline and needs no new power for the plugin.

The loop is Freefall's planner loop written again in TypeScript (see `THIRD_PARTY_NOTICES.md`), without its voice, overlay, pointer lane or safety gate. Running Freefall itself, as a package or a sidecar, was not chosen: it is a Python app with its own model keys, and its safety gate would sit beside the app's approvals instead of inside them.

| Part | Here |
|---|---|
| Seeing the screen | `sandbox.display.screenshot` of the Bot's container. The frame goes to the planner only and is not stored in the transcript. Nothing is taken while the owner holds the screen. |
| `press #N`, `type #N "..."`, `focus #N` | The `[n]` element list the `computer` tool prints, and its `press_element`, `type_element`, `focus_element` actions. On a web page `focus` is a click on the element, and is judged and shown as one. |
| Mouse and keys | One `computer` call per action (`plugins/computer/tool.ts`). Key names are translated (`return` to `Return`, `cmd` to `super`). |
| `inspect X Y W H` | `sandbox.display.zoom`; the crop is attached to the next planning call. |
| Voice, overlay and Mac-app commands | Refused by name, with a sentence the planner reads next. |

## Which model plans

The Bot's own model, through the app's model routing: `ctx.claude.stream` with the screenshot as an image block and no tools. There are no new keys and no model setting. An unattended run (a routine) uses the owner's Background model when the Bot's model only runs attended. A model that cannot read images is refused with a sentence. The calls are in the usage record like any other, and Stop reaches them.

## Limits

Every planning call sends a screenshot, so the number of them is what a run costs.

- **25 planning calls** per run unless the Bot asks for another number, and never more than **40**. All runs of one turn of the Bot share the same 40, so starting run after run does not get around it. Replies, the retry after a failed one and the `done` check all count. The run card shows "7 of 25 planning calls".
- A task of 2,000 characters. A longer one is refused with a sentence, over the API and typed in the chat, also when it is sent into a running turn or waits behind one. The Bot cannot run a shorter one in its place in the turn that reads it, unless the owner sends a shorter command.
- 60 actions, six commands per reply, 2,000 characters of typed text per command, and 8 minutes, not counting time spent waiting on an approval. The server's own 10-minute limit on one tool call does not apply to `screenagent_run`, because it would count that waiting time.
- **No progress ends the run.** Three looks in a row at a screen it has already been shown, or the same commands four times running, end it as "Got stuck". Replies that only zoom in do not count, and replies that only wait may find nothing new eight times (a slow page, a download).

## An action that ends with an error

The `computer` tool sends the click or key first and takes its picture after, so an error does not mean that nothing happened. The step shows as failed with "may have run", and the planner is told to check the new screenshot before it repeats the command. A `done` after it is checked against the screen, and the Bot's report marks the step the same way. A refusal (a No, a password field, a number that means something else now) is known not to have run and says so.

## What ends a run at once

Every wait in the loop (the model, an action, a card, a screenshot) is raced against the run's stop signal, and the first three rows are checked before each look and action and four times a second in between. Whether the computer is still on is asked before each action, when a screenshot fails, and every few seconds in between, also while the planner writes or a card waits.

| What happens | The card says |
|---|---|
| The owner takes the screen (known from the app and from the tool's own refusal, never from words on a page) | Paused: you have the screen |
| The Bot is deleted | (the chat is gone; its runs are forgotten, the task text included) |
| The switch is turned off, or the plugin for that Bot | Stopped |
| Stop on the card, the chat's Stop, Stop all, `POST /api/screenagent/runs/:id/stop` | Stopped |
| An action is denied, by the owner or by a rule | Denied. It does not look for another way. |
| The owner writes in the chat instead of answering a card | Stopped. The Bot reads what they wrote. |
| The owner writes in the chat while it works | Stopped, once the action under way is over. The Bot reads the message next and decides whether to go on. |
| The computer is off, or stops in the middle (while a screenshot is taken too) | The computer is off |
| The owner writes in the chat (a `/screenagent` command included) while a routine's run works | Stopped. The routine's turn runs again after the owner's; the owner's own run starts once the old one let go of the screen. |

The card speaks to the owner; the Bot gets its own sentence for each of these (who stopped it, who has the screen, that a No is a No) ahead of the fenced report. After Stop, no other run starts in that turn of the Bot unless the owner writes again.

A card that was waiting on the run closes with it, so an answer that comes later runs nothing. On the way out the loop lets go of every key and mouse button it pressed, straight on the display, so that works after the turn was cancelled too. That includes a press whose call ended with an error. A mouse button comes up in the corner of the screen, so that letting go does not finish the click or drop the run was stopped before. A run that was asked for but not started yet is withdrawn with its turn. The loop lives in the server process and holds no process or container of its own; a card left "Working" by a server restart is closed at start.

**A computer that is off** is never started by a run. The run ends before any planning call (or, when it stops later, without asking about another step), the chat gets the usual card with **Start the computer**, and the Bot is told that only the owner can start it. The owner can also ask for it in the command itself (`/screenagent start your computer and open example.com`), which counts as the yes that `plugins/computer/gate.ts` looks for.

## Safety

- **Every click, key and typed text is a `computer` tool call** made with `ToolCtx.callTool`, so it goes through the turn's own pipeline: the owner's tool policy, the Bot's mode for its screen, the approval card, the untrusted-content rule, the password guard, the audit log (`computer_action`, never the typed text) and the 60-actions-per-turn cap. The tool's name is fixed in the plugin; the planner only chooses the input, so it cannot reach another tool.
- **The planner cannot approve anything.** The plugin does not hold the `gate` capability and never calls the approval gate. Reading the screen makes the turn untrusted, so after the first look each click or key asks the owner unless that Bot has Skip permissions on. With Skip on, a payment or send click still asks, and a sign-in click is refused and left to the owner. That goes for whatever would press the control: `press`, `click`, `focus` on a web page, `drag`, `hold mouse` and `release mouse` (judged where the pointer is), Enter, and Space, also as a space in typed text. When it cannot be known what would be pressed (Tab and then Space in one command, a pointer that cannot be found), the owner is asked.
- **Only turns with a run are judged this way.** `judgeEveryPress(turn)` (`plugins/computer/tool.ts`) turns the wider rules and the element names on the cards on when a run starts, until that turn ends. In every other turn, and always with the switch off, a Bot's own `computer` calls are judged and shown as they were before this plugin: clicks and element presses, and Enter and Space given as a key. `ordinary-turn.test.ts` holds that list.
- **Everything off the screen is data.** The planner's prompt opens and closes with the task, which never changes during a run. Element text, feedback and the planner's own notes sit between in a fence they cannot close, one line each. What the Bot gets back is our own words first, then the planner's summary in a fence marked as untrusted data, and `screenagent_run` is in the manifest's `untrusted` list, so the Bot's turn is treated like one that read a web page. The plugin stores nothing it read as a memory, routine or setting.
- **Only the Bot's computer.** The plugin reaches the screen through the `sandbox` slot. It has no tool for the server's own computer, opens no port and starts no process.

## From other devices

Nothing new is exposed. A phone or another computer reaches this server the way it already does.

| Do | How | Who |
|---|---|---|
| Start | Type `/screenagent <task>` in the Bot's chat, or `POST /api/screenagent/runs` `{ agentId, task }`, which sends that message and returns the run | The route needs the owner token or a device with owner rights |
| Watch | The Bot's chat: the run card (status, planning calls, steps; iOS draws the generic card) and one `computer` line per action. Or `GET /api/screenagent/runs?agentId=` and `GET /api/screenagent/runs/:id` | Any signed-in client |
| Stop | The card's Stop, the chat's Stop, or `POST /api/screenagent/runs/:id/stop` | The route needs the owner token or a device with owner rights |
| Approve | The usual approval cards and `/api/approvals` | As for any tool |

## Tests

- `grammar.test.ts`, `loop.test.ts`: the parser and the loop against a fake computer and a scripted planner: dispatch while streaming, refusals, limits, repeated screens, renumbered elements, Stop letting go of held input, the `done` check, the prompt's fence.
- `screenagent.test.ts`: the plugin in a real server context with a fake screen: off by default, the owner command (also sent to a busy Bot, two of them, one corrected in plain words, one that comes with another request and is answered with two calls in one reply, or one sent beside the turn), the Bot tool, approvals with and without Skip permissions, a page that gives orders, a computer that is off or stops in the middle, takeover, a page that claims one, a result the server cut, a picture that fails right after a click, Bot delete, and the API with owner, device and no token.
- `loop.turnread.test.ts`: `TurnState.read`, the list of the owner's messages a turn has read, which is how the tool finds the command, and `TurnState.round`, which tells calls of one reply from later ones.
- `plugins/computer/ordinary-turn.test.ts`: what the `computer` tool judges, shows and sends in a turn without a run. It passes on the code from before this plugin too.
- `packages/desktop/e2e/pr/freefall-driven-bot-computer-c7b3.spec.ts`: the Labs switch, the slash command and the run card.
- `live.apple.test.ts`, opt-in on a Mac with Apple containers: `BOATHOUSE_LIVE_SCREENAGENT=1` runs a typed command on a real Bot computer with a scripted planner (no model usage). `BOATHOUSE_LIVE_SCREENAGENT_MODEL=1` adds a run planned by the owner's signed-in Claude, which spends plan usage. There is no such test for Docker.

## Known limits

- **An owner command is a Bot turn**, so the Bot's model has to make one tool call first. If it answers without doing so, the run ends as "The Bot answered without starting the run." Starting the loop without a Bot turn would need the plugin to ask the approval gate itself; `plugins/contract.test.ts` keeps the list of plugins that may, for the owner to review.
- **Approvals make it slow.** Without Skip permissions every action after the first look asks. Even with Skip on, Enter asks wherever the `computer` tool cannot rule out a send, and the browser's address bar is such a place. So does Enter in an editor that lives in a frame, whatever it holds, and a space typed while a button that may send, or a frame of another site, has the focus.
- **One model does everything.** The planner and the `done` check share the Bot's model.
- **Two screenshots per action.** The `computer` tool takes one and the loop takes its own. On a screen that never stands still (a video, a blinking cursor) it also lists the elements again before each element command, which is one more `computer` line in the chat.
- The command runs on the computer of the Bot whose chat it is typed in; there is no picker.
- **After a server restart** a turn that is picked up again no longer knows which message it answers, so a run it starts has the task as the Bot words it.
