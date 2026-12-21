# pl review

Reviewed every key with context (nearly all of the 4,950) in reading order, plus the glossary terms across all chunks. 153 edits; all 11 chunks pass tools/check.mjs.

Left as is on purpose: Stage, Crew, Bot, Tabs, worktree, commit, push (glossary); "Tabs" key = Karty (browser tabs); "Open issues/pull requests" buttons (open the list); "Region" = Obszar (selection tool); `{v0} run {name}` (shell command text); Wyślij for Send/Upload split fixed below.

## Consistency and accuracy edits

| English key | Before | After | Why |
|---|---|---|---|
| Authored | Autorstwo | Utworzone przeze mnie | Group heading of own pull requests |
| Build | Budowanie | Zbuduj | Button action; glossary build |
| Check out | Checkout | Przełącz | Glossary checkout = przełącz (verb) |
| Checks | Sprawdzenia | Testy kontrolne | Glossary: checks |
| Compress memories | Kompresuj wspomnienia | Kompresuj pamięć | "Wspomnienia" is not the Bot memory term |
| Copy ID | Skopiuj identyfikator | Kopiuj identyfikator | Copy = Kopiuj everywhere |
| Copy MCP URL | Skopiuj adres URL MCP | Kopiuj adres URL MCP | Copy = Kopiuj everywhere |
| Copy URL | Skopiuj adres URL | Kopiuj adres URL | Copy = Kopiuj everywhere |
| Copy a line to say | Skopiuj zdanie do powiedzenia | Kopiuj zdanie do powiedzenia | Copy = Kopiuj everywhere |
| Copy address | Skopiuj adres | Kopiuj adres | Copy = Kopiuj everywhere |
| Copy branch name | Skopiuj nazwę gałęzi | Kopiuj nazwę gałęzi | Copy = Kopiuj everywhere |
| Copy checkout command | Skopiuj polecenie checkoutu | Kopiuj polecenie checkoutu | Copy = Kopiuj everywhere |
| Copy command | Skopiuj polecenie | Kopiuj polecenie | Copy = Kopiuj everywhere |
| Copy full path | Skopiuj pełną ścieżkę | Kopiuj pełną ścieżkę | Copy = Kopiuj everywhere |
| Copy image | Skopiuj obraz | Kopiuj obraz | Copy = Kopiuj everywhere |
| Copy mention | Skopiuj wzmiankę | Kopiuj wzmiankę | Copy = Kopiuj everywhere |
| Copy path | Skopiuj ścieżkę | Kopiuj ścieżkę | Copy = Kopiuj everywhere |
| Copy request for admin | Skopiuj żądanie dla administratora | Kopiuj żądanie dla administratora | Copy = Kopiuj everywhere |
| Copy update command | Skopiuj polecenie aktualizacji | Kopiuj polecenie aktualizacji | Copy = Kopiuj everywhere |
| Duplicate | Duplikat | Duplikuj | Menu verb, like macOS |
| Helper of … | Pomocnik… | Pomocnik dla … | Lost "of" |
| How long a sent email waits so you can undo it. Off sends right after you approve. | Jak długo wysłany e-mail czeka, abyś mógł go cofnąć. Wyłączone wysyła od razu po zatwierdzeniu. | Jak długo wysłany e-mail czeka, aby można go było cofnąć. Wyłączone wysyła od razu po zatwierdzeniu. | Gendered "abyś mógł" |
| Labs | Laboratorium | Labs | Name kept as in "Back to Labs" and "(Labs)" |
| Left | Lewa | Po lewej | Panel side option; Right is "Po prawej" |
| Link server | Połącz serwer | Powiąż serwer | Consistent with Powiąż |
| Linked pull requests | Powiązano pull requesty | Powiązane pull requesty | Heading, not a past-tense verb |
| Linked servers | Połączone serwery | Powiązane serwery | Consistent with Powiąż |
| Model and effort | Model i nakład | Model i wysiłek | Match "Effort" = Wysiłek |
| Needs sign-in | Wymagają logowania | Wymaga logowania | Singular badge on one account |
| Never settle automatically | Nigdy nie zamykaj automatycznie | Nigdy nie kończ automatycznie | Consistent with "Kończ bezczynne sesje" |
| No workflow files yet. New file starts from a small example. | Brak plików przepływów pracy. Nowy plik zaczyna się od małego przykładu. | Brak plików workflow. Nowy plik zaczyna się od małego przykładu. | Workflow kept as one word everywhere |
| Not sent until you submit the review | Nie zostanie wysłane, dopóki nie prześlesz przeglądu | Nie zostanie wysłane, dopóki nie wyślesz przeglądu | Follows Submit = Wyślij |
| Offline: it snoozes when Tabs reconnects | Offline: zostanie odroczone po ponownym połączeniu Tabs | Offline: zostanie odłożone po ponownym połączeniu Tabs | Consistent snooze wording |
| Opens the page on the Bot's screen so you can sign in yourself. | Otwiera stronę na ekranie Bota, abyś mógł zalogować się samodzielnie. | Otwiera stronę na ekranie Bota, aby można było zalogować się samodzielnie. | Gendered "abyś mógł" |
| Out of usage until {time}. Using {model}. | Brak użycia do {time}. Używany model: {model}. | Limit użycia wyczerpany do {time}. Używany model: {model}. | "Brak użycia" meant the opposite |
| Out of usage. Using {model}. | Brak użycia. Używany model: {model}. | Limit użycia wyczerpany. Używany model: {model}. | "Brak użycia" meant the opposite |
| Plan first is on. Turn off | Najpierw plan jest włączone. Wyłącz | Tryb „Najpierw plan” jest włączony. Wyłącz | Broken grammar |
| Queue for after this turn (Alt+Enter) | Zakolejkuj na po tej turze (Alt+Enter) | Dodaj do kolejki po tej turze (Alt+Enter) | Unnatural "Zakolejkuj na po" |
| Raw health | Surowy stan zdrowia | Surowy stan | Glossary: health = stan |
| Re-import logins? | Zaimportować ponownie loginy? | Zaimportować ponownie dane logowania? | Glossary: login = dane logowania |
| Run the repo's git hooks | Uruchamiaj hooki gita repozytorium | Uruchamiaj haki gita repozytorium | Glossary: hook = hak |
| Runs are silent unless the Bot decides you should know. | Uruchomienia są ciche, chyba że Bot uzna, że powinieneś o nich wiedzieć. | Uruchomienia są ciche, chyba że Bot uzna, że warto Cię o nich poinformować. | Gendered "powinieneś" |
| Save your memories to a file, or load them from one. | Zapisz swoje wspomnienia do pliku lub wczytaj je z pliku. | Zapisz pamięć do pliku lub wczytaj ją z pliku. | "Wspomnienia" is not the Bot memory term |
| Saved addresses differ from what the server is using. Restart the server to apply them. | Zapisane adresy różnią się od tych, których używa serwer. Zrestartuj serwer, aby je zastosować. | Zapisane adresy różnią się od tych, których używa serwer. Uruchom ponownie serwer, aby je zastosować. | Restart = Uruchom ponownie everywhere |
| Search memories | Szukaj we wspomnieniach | Szukaj we wpisach pamięci | "Wspomnienia" is not the Bot memory term |
| Sessions use the Claude account you are logged in to in the Claude CLI. No key is passed. | Sesje korzystają z konta Claude, na które jesteś zalogowany w Claude CLI. Żaden klucz nie jest przekazywany. | Sesje korzystają z konta Claude, na które zalogowano w Claude CLI. Żaden klucz nie jest przekazywany. | Gendered "zalogowany" |
| Settle | Dokończ | Zakończ | Glossary: settled = zakończone |
| Settle all | Dokończ wszystkie | Zakończ wszystkie | Glossary: settled = zakończone |
| Settle this session? | Dokończyć tę sesję? | Zakończyć tę sesję? | Glossary: settled = zakończone |
| Settle {v0} sessions? | Dokończyć {v0} sesji? | Zakończyć sesje: {v0}? | Glossary: settled = zakończone |
| Settled | Dokończone | Zakończone | Glossary: settled = zakończone |
| Settled "{title}" | Dokończono „{title}” | Zakończono „{title}” | Glossary: settled = zakończone |
| Settled {what} | Dokończono {what} | Zakończono: {what} | Glossary: settled = zakończone |
| Settled · {total} | Dokończone · {total} | Zakończone · {total} | Glossary: settled = zakończone |
| Show home button | Pokaż przycisk Ekran główny | Pokaż przycisk strony głównej | Browser home button, not the app Ekran główny |
| Show sidebar | Pokaż panel boczny | Pokaż pasek boczny | Glossary: sidebar = pasek boczny |
| Skip hooks (default) | Pomijaj hooki (domyślnie) | Pomijaj haki (domyślnie) | Glossary: hook = hak |
| Snooze | Uśpij | Odłóż | Consistent snooze wording |
| Snooze presets | Ustawienia drzemki | Ustawienia odkładania | Consistent snooze wording |
| Snooze until | Drzemka do | Odłóż do | Consistent snooze wording |
| Snooze until I resume | Drzemka do mojego wznowienia | Odłóż do mojego wznowienia | Consistent snooze wording |
| Snoozed | Uśpione | Odłożone | Consistent snooze wording |
| Snoozed {what} until you wake it | Drzemka dla: {what}, do czasu wybudzenia | Odłożono {what}, aż to wznowisz | Consistent snooze wording |
| Snoozed {what} until {when} | Drzemka dla: {what}, do {when} | Odłożono {what} do {when} | Consistent snooze wording |
| Snoozed · {length} | Drzemka · {length} | Odłożone · {length} | Consistent snooze wording |
| Some settings are managed by your organization and cannot be changed here. | Niektóre ustawienia zarządza Twoja organizacja i nie można ich tu zmienić. | Niektórymi ustawieniami zarządza Twoja organizacja, więc nie można ich tu zmienić. | Wrong case governed by "zarządza" |
| Stack: layer {v0} of {length} | Stos: warstwa {v0} z {length} | Stack: warstwa {v0} z {length} | "stack" kept as in Rebase stack |
| Steer | Steruj | Kieruj | One verb for steer |
| Steer · waiting to be read | Sterowanie · czeka na odczytanie | Kierowanie · czeka na odczytanie | One verb for steer |
| Stop entire workflow | Zatrzymaj cały przepływ pracy | Zatrzymaj cały workflow | Workflow kept as one word everywhere |
| Subagent | Subagent | Podagent | Glossary: subagent = podagent |
| Subagents | Subagenci | Podagenci | Glossary: subagent = podagent |
| Subagents and side chats | Subagenci i rozmowy boczne | Podagenci i rozmowy boczne | Glossary: subagent = podagent |
| Submit | Prześlij | Wyślij | Frees Prześlij for Upload |
| Submit review | Prześlij przegląd | Wyślij przegląd | Frees Prześlij for Upload |
| Texts still wait 90 seconds so you can cancel. | Wiadomości SMS nadal czekają 90 sekund, abyś mógł je anulować. | Wiadomości SMS nadal czekają 90 sekund, aby można je było anulować. | Gendered form |
| The 1Password CLI (op) is not installed or not signed in. Install it and turn on its desktop app integration. | 1Password CLI (op) nie jest zainstalowane lub nie jesteś zalogowany. Zainstaluj je i włącz integrację z aplikacją na komputer. | 1Password CLI (op) nie jest zainstalowane lub nie jest zalogowane. Zainstaluj je i włącz integrację z aplikacją na komputer. | Gendered form |
| The hub holds logins Tabs cannot read: {v0}. | Hub przechowuje loginy, których Tabs nie może odczytać: {v0}. | Hub przechowuje dane logowania, których Tabs nie może odczytać: {v0}. | Glossary: login = dane logowania |
| This folder is empty. Drop a file here, or use Upload or New note. | Ten folder jest pusty. Upuść tu plik albo użyj Wyślij lub Nowa notatka. | Ten folder jest pusty. Upuść tu plik albo użyj Prześlij lub Nowa notatka. | Consistent upload wording |
| Transcript | Transkrypt | Transkrypcja | Glossary: transcript |
| Uncommitted | Niezcommitowane | Bez commita | Spelling "Niezcommitowane" was wrong |
| Upload | Wyślij | Prześlij | Upload was Wyślij (= Send) in one place and Prześlij in another |
| Upload files | Wyślij pliki | Prześlij pliki | Consistent upload wording |
| Upload image | Wyślij obraz | Prześlij obraz | Consistent upload wording |
| Upload or drop a file here. | Wyślij lub upuść tu plik. | Prześlij lub upuść tu plik. | Consistent upload wording |
| Upload photo | Wyślij zdjęcie | Prześlij zdjęcie | Consistent upload wording |
| Uploading | Wysyłanie | Przesyłanie | Consistent upload wording |
| Uploading attachments | Wysyłanie załączników | Przesyłanie załączników | Consistent upload wording |
| Uploading… | Wysyłanie… | Przesyłanie… | Consistent upload wording |
| Uploads | Wysłane pliki | Przesłane pliki | Consistent upload wording |
| Workflow started | Uruchomiono przepływ pracy | Uruchomiono workflow | Workflow kept as one word everywhere |
| You allowed this site, so {name} can work here without asking each time. | Zezwolono na tę witrynę, więc {name} może tu działać bez pytania za każdym razem. | Witryna jest dozwolona, więc {name} może tu działać bez pytania za każdym razem. | Impersonal, no gendered form |
| You're driving. {name} is paused. | Prowadzisz ty. {name}: wstrzymano. | Sterujesz Ty. {name} jest wstrzymany. | Broken word order |
| {name} is driving | {name} prowadzi | {name} steruje | Consistent with "Ty sterujesz" |

## Formal "Ty" capitalisation (59 entries)

Catalog mixed Twój/twój, Ciebie/ciebie, Ty/ty (139 capital vs 71 lowercase). Normalised to the majority capital form. Entries:

- Pause that ends your turn
- Plan first, then wait for your approval. Click to turn off
- Read a PDF on your computer
- Read a PDF on your computer?
- Read a file on your computer
- Read a file on your computer?
- Read a terminal session on your computer
- Read a terminal session on your computer?
- Read files on your local computer
- Read files on your local computer?
- Remove your phone address?
- Repositories of your coding projects are included on their own{v0}. Add a repository, a Linear team or a Jira project here to include more.
- Things this Bot does on a schedule. It does them on its own and tells you the result.
- This page may be using your camera, microphone or screen
- This program runs on your Mac with your user's access
- This program will run on your Mac with your user's access.
- This program will run on your Mac with your user's access. It will be labelled "Not sandboxed".
- This runs in your current checkout.
- This runs the project's own code on the computer this session runs on, in its worktree, as you.
- This runs the project's own command in this session's folder, as you. Its output goes into the session.
- This server offers {n} tools. They are third-party code: read them, then add. They are pinned, and you review any later change.
- This server offers {n} tools. They are third-party code: read them, then approve. They are pinned, and you review any later change.
- Type into a terminal session on your computer
- Type into a terminal session on your computer?
- Undo a file write on your computer
- Undo a file write on your computer?
- Waiting for you
- Waiting for your answer in the open session tab: {v0}
- Waiting for your browser
- Waiting on you
- We make a long random address (a "topic") only you know. In ntfy, tap + and subscribe to it.
- What this Bot picked up from you in chat. It applies them next time.
- When a coding session you started finishes
- When off, Bots keep going and you get a warning.
- When you are in the app on another tab, a session that needs you, finishes or fails shows as a toast inside Tabs. Off: the system banner.
- Whether a Bot may run commands on the computer you are using. Each paired computer, including the server, has its own choice under Settings > Connections > Paired devices.
- Which CLI runs your Bots' coding sessions. A Bot can pick its own in its settings.
- With tool calls shown: keep every one, only the ones that failed (a call stays visible while it runs), or Zen: just your messages and the last reply of each turn. Applies to Bot chats and coding sessi
- Working in the local workspace because your home server did not answer. Nothing here is saved to it.
- Write a file on your computer
- Write a file on your computer?
- Write files on your local computer
- Write files on your local computer?
- Writing your notes
- Your Bot does these on its own and tells you the result.
- Your default app saved this file, and you have unsaved edits here.
- Your own Codex plugins, apps and MCP servers can control apps on your Mac and are not covered by approval cards. Off by default; takes effect for new sessions.
- Your pull requests across repos, with merge, ready and close as your own presses. Reads through gh on this computer.
- macOS asks for Accessibility the first time, so Tabs can paste for you.
- the real claude TUI in a terminal you can watch and type into. Claude Code approvals still come to your Tabs cards, and each finished turn reports.
- {host} offers this file ({size}). It is saved in the Bot downloads folder, not in your Downloads, and is not opened.
- {length} earlier, each approved by you: {v1}
- {name} ({v1}) is not on your ChatGPT plan, so it is billed to your API key.
- {name} checks with you before it buys, sends or signs in.
- {name} hears the room and suggests. It never speaks for you.
- {name} needs you: {line}
- {size} MB on another computer. It is sent only if you ask.
- {v0} is not this one. {label} reaches it over SSH, with your own key, at the address you give here (for example me@box.local or a Tailscale name). Unverified: no remote machine was available to test t
- − is the Bot's version (v{version}), + is yours. Keep mine saves yours on top of it.
