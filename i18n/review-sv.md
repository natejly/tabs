# sv review

Reviewer pass over all 4,950 sv entries (read in full, all 11 chunks). Edits made in place in out/sv/*.json; check.mjs prints OK for c01-c11.

Rules applied across every chunk (glossary consistency): Bot plural is always Bottar (was a mix of Bots, botar, Bottar, and lowercase bot/boten); kodsession, kodagent, kodningsmotor (was kodning-/kod- mixed); worktree, not arbetsträd; download = hämta (not ladda ned); Discard = förkasta; Reload = ladda om; Expand = fäll ut; Stage = Scen(en); composer = meddelandefält; plan (not abonnemang/prenumeration); parkopplad (not ihopkopplad); inaktiv (not overksam); skalkommando (not shell-); i dag / i morgon / i går; "this Mac" = den här Macen; no space before the ellipsis (mirrors English).

Misaligned pair fixed: "Every hour" and "Every line that looks like a question gets an answer." had swapped translations.

| English key | Before | After | Why |
|---|---|---|---|
| All repositories | Alla repon | Alla repositorier | English "repositories": use the glossary term, not slang plural |
| Back a sentence | Ett steg bakåt i meningen | En mening bakåt | natural phrasing for text navigation |
| Forward a sentence | Framåt en mening | En mening framåt | mirrors "En mening bakåt" |
| Cache hit rate | Cacheträffar | Träffandel i cachen | "Cacheträffar" reads as a count; this is a rate |
| Cached: {cachedPct}% | Cachat: {cachedPct}% | Cachat: {cachedPct} % | Swedish puts a space before %, as the rest of the file does |
| Colour-blind colours | Färgblindsfärger | Färgblindsvänliga färger | "Färgblindsfärger" is not idiomatic |
| Colour-blind colours in diffs | Färgblindsfärger i diffar | Färgblindsvänliga färger i diffar | same |
| Daily brief and meeting cards | Dagliga sammanfattningar och mötesbrief | Dagliga sammanfattningar och möteskort | "mötesbrief" is not a word; card = kort |
| Post meeting cards in | Posta mötekort i | Posta möteskort i | compound "mötekort" is misspelled |
| Discard | Kasta | Förkasta | macOS term for Discard |
| Discard the session when a run has nothing to report | Kasta sessionen när en körning inte har något att rapportera | Förkasta sessionen när en körning inte har något att rapportera | Discard = förkasta |
| Discard your changes? | Kasta dina ändringar? | Förkasta dina ändringar? | Discard = förkasta |
| Draft discarded | Utkastet kasserades | Utkastet förkastades | Discard = förkasta |
| Reload (discard my edits) | Läs in igen (kasta mina ändringar) | Ladda om (förkasta mina ändringar) | Reload = ladda om; Discard = förkasta |
| Draw the keys you press and where you click on your own recordings. Nothing type | Rita de tangenter du trycker på och var du klickar i dina egna inspelningar. Inget som skr | Rita ut tangenterna du trycker på och var du klickar i dina egna inspelningar. Inget som s | "Rita de tangenter" was ungrammatical |
| Duplicate | Dubblett | Duplicera | menu verb, not the noun "Dubblett" |
| Engines & Macs | Motorer och Macar | Motorer och Mac-datorer | "Macar" is not a natural plural |
| Enter Full Screen | Gå till helskärm | Aktivera helskärmsläge | macOS Swedish wording |
| Exit Full Screen | Avsluta helskärm | Avsluta helskärmsläge | macOS Swedish wording |
| Exit full screen | Avsluta helskärm | Avsluta helskärmsläge | macOS Swedish wording |
| Every hour | Varje rad som ser ut som en fråga får ett svar. | Varje timme | sv text had been swapped with the next key (misaligned) |
| Every line that looks like a question gets an answer. | Varje timme | Varje rad som ser ut som en fråga får ett svar. | sv text had been swapped with the previous key (misaligned) |
| Expand | Expandera | Fäll ut | Expand = fäll ut, matching Collapse = fäll ihop and "Fäll ut plan" |
| Expand all | Expandera alla | Fäll ut alla | same |
| Expand all folders (up to 150) | Expandera alla mappar (högst 150) | Fäll ut alla mappar (högst 150) | same |
| Expand chat | Expandera chatten | Fäll ut chatten | same |
| Expand folders | Expandera mappar | Fäll ut mappar | same |
| Expand notes live | Expandera anteckningar direkt | Fäll ut anteckningar direkt | same |
| Expand the screen | Expandera skärmen | Fäll ut skärmen | same |
| Expanded notes | Expanderade anteckningar | Utfällda anteckningar | same |
| Expanding… | Expanderar… | Fäller ut… | same |
| Extra deny rules | Extra nekanderegler | Extra regler för att neka | "nekanderegler" is not a word |
| First message | Första meddelande | Första meddelandet | definite form for a field label |
| First message (optional) | Första meddelande (valfritt) | Första meddelandet (valfritt) | same |
| Float over chat | Flyt över chatten | Sväva över chatten | "Flyt" is not an imperative; "svävar" is used elsewhere for the floating preview |
| Fork from this response | Forka från det här svaret | Förgrena från det här svaret | "Forka" clashed with "Förgrena" used for the same action |
| Free | Fri | Ledig | calendar free/busy: Ledig, not Fri |
| Hide Stage | Dölj Stage | Dölj Scenen | glossary: Stage = Scen |
| Show Stage | Visa Scen | Visa Scenen | glossary: Stage = Scen |
| Resize Stage | Ändra storlek på Scen | Ändra storlek på Scenen | glossary: Stage = Scen |
| Hold before sending | Vänta innan skickande | Vänta innan det skickas | nominal "skickande" is stilted |
| How often Tabs fetches each open session's branch in the background, so the Pull | Hur ofta Tabs hämtar varje öppen sessions gren i bakgrunden, så att knappen Hämta och räkn | Hur ofta Tabs hämtar varje öppen sessions gren i bakgrunden, så att knappen Hämta och anta | "efterliggande" is not a word |
| Inspect | Granska | Inspektera | web inspector; "Granska" is the glossary term for Review |
| Issues of your coding projects (GitHub, GitLab, Forgejo, Azure DevOps) use the c | Ärenden i dina kodningsprojekt (GitHub, GitLab, Forgejo, Azure DevOps) använder kommandora | Ärenden i dina kodningsprojekt (GitHub, GitLab, Forgejo, Azure DevOps) använder kommandora | Source control is Versionshantering elsewhere |
| Could not open the Downloads folder | Det gick inte att öppna mappen Hämtningar | Det gick inte att öppna mappen Hämtade filer | macOS folder name is Hämtade filer, as in the other string |
| More composer controls | Fler kontroller för inmatningsfältet | Fler kontroller för meddelandefältet | glossary: composer = meddelandefält |
| Rich text composer | Inmatningsfält med formaterad text | Meddelandefält med formaterad text | glossary: composer = meddelandefält |
| Off: the prompt box follows the interface font, and code and the terminal share  | Av: meddelanderutan följer gränssnittets typsnitt, och kod och terminalen delar ett monosp | Av: meddelandefältet följer gränssnittets typsnitt, och kod och terminalen delar ett monos | glossary: composer = meddelandefält |
| The message box shows Markdown as you type: bold, lists, quotes, headings and co | Meddelanderutan visar Markdown medan du skriver: fetstil, listor, citat, rubriker och kodb | Meddelandefältet visar Markdown medan du skriver: fetstil, listor, citat, rubriker och kod | glossary: composer = meddelandefält |
| The message box. 15 px is the default. | Meddelanderutan. 15 px är standard. | Meddelandefältet. 15 px är standard. | glossary: composer = meddelandefält |
| Next turn | Nästa omgång | Nästa tur | glossary: turn = tur |
| Previous turn | Föregående omgång | Föregående tur | glossary: turn = tur |
| Turn | Omgång | Tur | glossary: turn = tur |
| Turn navigation | Turnavigering | Navigera mellan turer | "Turnavigering" reads as "tour navigation" |
| Turn {sel} is undone: its changes are not in the files now. Redo puts them back. | Tur {sel} är ogjord: dess ändringar finns inte i filerna nu. Gör om lägger tillbaka dem. | Tur {sel} är ångrad: dess ändringar finns inte i filerna nu. Gör om lägger tillbaka dem. | "ogjord" is not idiomatic |
| No file type opens by itself. Use a download’s menu, “Always open files of this  | Ingen filtyp öppnas av sig själv. Använd en hämtnings meny, "Öppna alltid filer av den här | Ingen filtyp öppnas av sig själv. Använd menyn för en hämtning, "Öppna alltid filer av den | "en hämtnings meny" was clumsy |
| On another computer, paste the address the browser ended on (or the code it show | Klistra in adressen som webbläsaren slutade på (eller koden den visar) på en annan dator o | På en annan dator: klistra in adressen som webbläsaren slutade på (eller koden den visar)  | "på en annan dator" attached to the wrong clause |
| One message a day in the main Bot's chat when failures in the last 24 hours reac | Ett meddelande om dagen i huvudbotens chatt när misslyckanden under de senaste 24 timmarna | Ett meddelande om dagen i huvud-Botens chatt när misslyckanden under de senaste 24 timmarn | "huvudbotens" glued; Bot is capitalised |
| Open Accessibility | Öppna Tillgänglighet | Öppna Hjälpmedel | macOS pane is Hjälpmedel, as in "Tillåt hjälpmedel" |
| macOS asks for Accessibility the first time, so Tabs can paste for you. | macOS ber om Tillgänglighet första gången, så att Tabs kan klistra in åt dig. | macOS ber om Hjälpmedel första gången, så att Tabs kan klistra in åt dig. | macOS pane is Hjälpmedel |
| Plan limits | Abonnemangsgränser | Plangränser | "plan" is the glossary and file-wide term (Claude-plan), not abonnemang |
| Plan limits as what is left or what is used. | Abonnemangsgränser som det som är kvar eller det som är använt. | Plangränser som det som är kvar eller det som är använt. | same |
| Plan usage | Abonnemangsanvändning | Plananvändning | same |
| Plan usage windows | Perioder för abonnemangsanvändning | Perioder för plananvändning | same |
| Read plan limits from your own HTTP endpoint or a CLIProxyAPI hub. Unverified: b | Läs abonnemangsgränser från din egen HTTP-slutpunkt eller ett CLIProxyAPI-nav. Overifierat | Läs plangränser från din egen HTTP-slutpunkt eller ett CLIProxyAPI-nav. Overifierat: byggt | same |
| Put a Home button between Reload and the address bar of every Browser tab. It op | Lägg en Hem-knapp mellan Läs in igen och adressfältet på varje webbläsarflik. Den öppnar s | Lägg en Hem-knapp mellan Ladda om och adressfältet på varje webbläsarflik. Den öppnar star | Reload = ladda om |
| Reload | Läs in igen | Ladda om | Reload = ladda om (macOS wording) |
| Reload Tabs Window | Läs in Tabs-fönstret igen | Ladda om Tabs-fönstret | same |
| Reload This Page | Läs in den här sidan igen | Ladda om den här sidan | same |
| Remove. Another Bot becomes the home. | Ta bort. En annan Bot blir hem. | Ta bort. En annan Bot blir huvud-Bot. | "blir hem" was a literal translation |
| Resize canvas | Ändra storlek på arbetsytan | Ändra storlek på canvasen | "arbetsytan" is workspace; canvas stays Canvas |
| Room on | Rum på | Utrymme på | "Rum på" means a room; this is free space |
| Runs coding sessions with your own Cursor sign-in, through Cursor's SDK. Tabs as | Kör kodsessioner med din egen Cursor-inloggning, via Cursors SDK. Tabs frågar före varje k | Kör kodsessioner med din egen Cursor-inloggning, via Cursors SDK. Tabs frågar före varje k | broken verb forms in the list |
| Screenshot saved | Skärmbilden sparades | Skärmavbilden sparades | glossary: screenshot = skärmavbild |
| Serving | Betjänar | Serverval | "Betjänar" is not a usable tab name; matches the path used in another string |
| Serving: which Tabs server holds your chats and runs your Bots. Switching restar | Betjänar: vilken Tabs-server som håller dina chattar och kör dina Bots. Byte startar om ap | Serverval: vilken Tabs-server som håller dina chattar och kör dina Bots. Byte startar om a | same |
| Click the link there, or paste it in Settings > Serving > Pair a new server. | Klicka på länken där, eller klistra in den i Inställningar > Servering > Para ihop en ny s | Klicka på länken där, eller klistra in den i Inställningar > Serverval > Para ihop en ny s | same |
| Squash and merge | Squasha och merga | Squasha och slå ihop | glossary: merge = slå ihop |
| Tabs keeps chats, files and keys on your computer. Only what you send to a model | Tabs behåller chattar, filer och nycklar på din dator. Bara det du skickar till en modelle | Tabs behåller chattar, filer och nycklar på din dator. Bara det du skickar till en modelll | typo |
| The folder must be new or empty. Your live data is never overwritten. | Mappen måste vara ny eller tom. Dina levande data skrivs aldrig över. | Mappen måste vara ny eller tom. Dina aktiva data skrivs aldrig över. | "levande data" is a calque |
| This page did not load | Den här sidan laddades inte | Den här sidan lästes inte in | "laddades" is the wrong sense of load |
| Tokens | Token | Tokens | glossary: tokens (usage) |
| Unsent drafts | Osända utkast | Oskickade utkast | "Osända" is not a word |
| Unsplit | Dela inte upp | Ta bort delning | "Dela inte upp" was ambiguous |
| Where this session runs | Där den här sessionen körs | Var den här sessionen körs | label for "Where", not "Där" |
| Where you are using Tabs now | Där du använder Tabs nu | Var du använder Tabs nu | same |
| Your pull requests across repos, with merge, ready and close as your own presses | Dina pull requests i alla repon, med slå ihop, klar och stäng som dina egna tryck. Läser v | Dina pull requests i alla repon, med knappar för att slå ihop, markera som klar och stänga | garbled in translation |
| No Bots in this crew yet. Add one below. | Inga Bots i den här crewen än. Lägg till en nedan. | Inga Bottar i det här crewet än. Lägg till en nedan. | crew is neuter (crewet); Bots plural |
| Off by default. On: sessions and old Bot threads carrying one of the tags below  | Av som standard. På: sessioner och gamla bottrådar med någon av taggarna nedan försvinner  | Av som standard. På: sessioner och gamla Bot-trådar med någon av taggarna nedan försvinner | Bot capitalised, hyphenated compound |
| Brings your own Chrome browsing into Tabs. Bots never get it: it stays on this M | Tar med din egen Chrome-surfning in i Tabs. Bottar får den aldrig: den stannar på den här  | Tar med din egen Chrome-surfning in i Tabs. Bottar får den aldrig: den stannar på den här  | glossary keeps Keychain |
| Use your Claude subscription for chats, routines and background work. | Använd din Claude-prenumeration för chattar, rutiner och bakgrundsarbete. | Använd din Claude-abonnemang för chattar, rutiner och bakgrundsarbete. | one word for subscription: abonnemang |
| Your Claude login (subscription) | Din Claude-inloggning (prenumeration) | Din Claude-inloggning (abonnemang) | same |
|  · off for new Bots |  · av för nya Bots |  · av för nya Bottar | one plural for Bot: Bottar |
|  · on for new Bots |  · på för nya Bots |  · på för nya Bottar | one plural for Bot: Bottar |
|  · reading rows… {v0} |  · läser rader … {v0} |  · läser rader… {v0} | no space before … (mirrors English, Apple style) |
| 0 pages. Pages you visit here are kept on this Mac for address suggestions. | 0 sidor. Sidor du besöker här sparas på den här datorn för adressförslag. | 0 sidor. Sidor du besöker här sparas på den här Macen för adressförslag. | "this Mac" = den här Macen |
| 1Password app on this Mac | 1Password-appen på den här datorn | 1Password-appen på den här Macen | "this Mac" = den här Macen |
| A page with a saved login for its exact address fills in for you, or offers a pi | En sida med en sparad inloggning för exakt den adressen fylls i åt dig, eller visar en väl | En sida med en sparad inloggning för exakt den adressen fylls i åt dig, eller visar en väl | one plural for Bot: Bottar |
| Add a computer by its SSH host. Tabs runs ssh on this Mac, puts its daemon in ~/ | Lägg till en dator via dess SSH-värd. Tabs kör ssh på den här datorn, lägger sin bakgrunds | Lägg till en dator via dess SSH-värd. Tabs kör ssh på den här Macen, lägger sin bakgrundsp | "this Mac" = den här Macen |
| Add a folder… | Lägg till en mapp … | Lägg till en mapp… | no space before … (mirrors English, Apple style) |
| Add a known variable… | Lägg till en känd variabel … | Lägg till en känd variabel… | no space before … (mirrors English, Apple style) |
| Add a rule… | Lägg till en regel … | Lägg till en regel… | no space before … (mirrors English, Apple style) |
| Add feat/, fix/ ... chosen by the background model | Lägg till feat/, fix/ … valt av bakgrundsmodellen | Lägg till feat/, fix/… valt av bakgrundsmodellen | no space before … (mirrors English, Apple style) |
| Add tab to group… | Lägg till flik i grupp … | Lägg till flik i grupp… | no space before … (mirrors English, Apple style) |
| All Bots | Alla Bots | Alla Bottar | one plural for Bot: Bottar |
| An agent that is not installed is skipped until it is on this Mac's PATH. Sign i | En agent som inte är installerad hoppas över tills den finns i den här datorns PATH. Logga | En agent som inte är installerad hoppas över tills den finns i den här Macens PATH. Logga  | "this Mac" = den här Macen |
| Archive Bot… | Arkivera Bot … | Arkivera Bot… | no space before … (mirrors English, Apple style) |
| Attach files… | Bifoga filer … | Bifoga filer… | no space before … (mirrors English, Apple style) |
| Bots never keep a site permission: a camera, microphone or location request from | Bottar behåller aldrig en webbplatsbehörighet: en begäran om kamera, mikrofon eller plats  | Bottar behåller aldrig en webbplatsbehörighet: en begäran om kamera, mikrofon eller plats  | one plural for Bot: Bottar |
| Choose where the Simulator panel and a Bot's device tools run devices: another M | Välj var Simulator-panelen och en Bots enhetsverktyg kör enheter: en annan Mac över SSH, e | Välj var Simulator-panelen och en Bottar enhetsverktyg kör enheter: en annan Mac över SSH, | one plural for Bot: Bottar |
| Coding agents | Kodningsagenter | Kodagenter | one term: kodagent |
| Coding session | Kodningssession | Kodsession | one term: kodsession |
| Coding sessions | Kodningssessioner | Kodsessioner | one term: kodsession |
| Coding sessions reach your URL servers through a loopback address on this Mac, s | Kodningssessioner når dina URL-servrar via en loopback-adress på den här Macen, så en serv | Kodsessioner når dina URL-servrar via en loopback-adress på den här Macen, så en servertok | one term: kodsession |
| Command-line tools that run coding sessions for your Bots. Set up only the ones  | Kommandoradsverktyg som kör kodningssessioner för dina Bottar. Konfigurera bara de du anvä | Kommandoradsverktyg som kör kodsessioner för dina Bottar. Konfigurera bara de du använder. | one term: kodsession |
| Computers you add can run Bots, tools and coding sessions for this server. | Datorer du lägger till kan köra Bottar, verktyg och kodningssessioner för den här servern. | Datorer du lägger till kan köra Bottar, verktyg och kodsessioner för den här servern. | one term: kodsession |
| Connect at least one plan. A plan costs a flat monthly fee. Your Bots can use an | Anslut minst en plan. En plan kostar en fast månadsavgift. Dina Bots kan använda alla mode | Anslut minst en plan. En plan kostar en fast månadsavgift. Dina Bottar kan använda alla mo | one plural for Bot: Bottar |
| Copies each Bot's Library (files, canvases and crew files) into a "Tabs Backup"  | Kopierar varje Bots bibliotek (filer, canvas och Crew-filer) till en mapp som heter "Tabs  | Kopierar varje Bottar bibliotek (filer, canvas och Crew-filer) till en mapp som heter "Tab | one plural for Bot: Bottar |
| Could not download | Det gick inte att ladda ned | Det gick inte att hämta | glossary: download = hämta |
| Daily limit, all Bots | Daglig gräns, alla Bots | Daglig gräns, alla Bottar | one plural for Bot: Bottar |
| Default for all Bots… (Settings › Safety) | Standard för alla Bots… (Inställningar › Säkerhet) | Standard för alla Bottar… (Inställningar › Säkerhet) | one plural for Bot: Bottar |
| Deletes the package, its skills and its MCP servers (with any saved token), and  | Raderar paketet, dess färdigheter och dess MCP-servrar (med eventuell sparad token) och st | Raderar paketet, dess färdigheter och dess MCP-servrar (med eventuell sparad token) och st | one plural for Bot: Bottar |
| Download | Ladda ned | Hämta | glossary: download = hämta |
| Download and review | Ladda ned och granska | Hämta och granska | glossary: download = hämta |
| Draw the keys you press and where you click on your own recordings. Nothing type | Rita ut tangenterna du trycker på och var du klickar i dina egna inspelningar. Inget som s | Rita ut tangenterna du trycker på och var du klickar i dina egna inspelningar. Inget som s | one plural for Bot: Bottar |
| Each profile has its own logins and cookies, so you can be signed in to two acco | Varje profil har egna inloggningar och cookies, så du kan vara inloggad på två konton samt | Varje profil har egna inloggningar och cookies, så du kan vara inloggad på två konton samt | one plural for Bot: Bottar |
| Everything is a tab. Chat with AI Bots that can use the web for you, in a browse | Allt är en flik. Chatta med AI-Bots som kan använda webben åt dig, i en webbläsare som för | Allt är en flik. Chatta med AI-Bottar som kan använda webben åt dig, i en webbläsare som f | one plural for Bot: Bottar |
| Files your Bots make, and files you upload, collect here. Ask a Bot to write one | Filer som dina Bots skapar och filer du laddar upp samlas här. Be en Bot skriva en, eller  | Filer som dina Bottar skapar och filer du laddar upp samlas här. Be en Bot skriva en, elle | one plural for Bot: Bottar |
| For hosts with no command line tool (Bitbucket, GitCafe, TanStack Source, Cursor | För värdar utan kommandoradsverktyg (Bitbucket, GitCafe, TanStack Source, Cursor Origin) o | För värdar utan kommandoradsverktyg (Bitbucket, GitCafe, TanStack Source, Cursor Origin) o | one plural for Bot: Bottar |
| Hold or press twice | Håll in eller tryck två gånger | Håll ned eller tryck två gånger | one wording: håll ned |
| Hold ⌘Q or press it twice (default), or press it twice only. Turn the switch abo | Håll in ⌘Q eller tryck två gånger (standard), eller tryck bara två gånger. Stäng av reglag | Håll ned ⌘Q eller tryck två gånger (standard), eller tryck bara två gånger. Stäng av regla | one wording: håll ned |
| Hold ⌘Q to quit | Håll in ⌘Q för att avsluta | Håll ned ⌘Q för att avsluta | one wording: håll ned |
| How much Bots do on their own | Hur mycket Bots gör på egen hand | Hur mycket Bottar gör på egen hand | one plural for Bot: Bottar |
| How smooth a recording of a Browser tab is: hold Shift and click Capture screens | Hur mjuk en inspelning av en webbläsarflik är: håll in Skift och klicka på Ta skärmavbild  | Hur mjuk en inspelning av en webbläsarflik är: håll ned Skift och klicka på Ta skärmavbild | one wording: håll ned |
| How to tell me about coding sessions | Hur du vill bli underrättad om kodningssessioner | Hur du vill bli underrättad om kodsessioner | one term: kodsession |
| Installs a new release a day after it ships, only while no Bot or coding session | Installerar en ny version en dag efter att den släppts, bara medan ingen Bot eller kodning | Installerar en ny version en dag efter att den släppts, bara medan ingen Bot eller kodsess | one term: kodsession |
| Its files on this computer no longer match what you approved, so it is switched  | Dess filer på den här datorn stämmer inte längre med det du godkände, så den är avstängd f | Dess filer på den här datorn stämmer inte längre med det du godkände, så den är avstängd f | one plural for Bot: Bottar |
| Keep a work and a personal login for the same coding engine. Pick the account wh | Behåll en arbets- och en privat inloggning för samma kodmotor. Välj kontot när du startar  | Behåll en arbets- och en privat inloggning för samma kodningsmotor. Välj kontot när du sta | one term: kodningsmotor |
| Keep the side panel the same width when you switch Bots, instead of bringing bac | Behåll sidopanelen lika bred när du byter Bot, i stället för att återställa varje Bots ege | Behåll sidopanelen lika bred när du byter Bot, i stället för att återställa varje Bottar e | one plural for Bot: Bottar |
| Kept out of the $ and / menus, and hidden from Claude Code, Codex and your Bots. | Hålls utanför $- och /-menyerna och är dolda för Claude Code, Codex och dina Bots. Ta bort | Hålls utanför $- och /-menyerna och är dolda för Claude Code, Codex och dina Bottar. Ta bo | one plural for Bot: Bottar |
| Logins for Bots | Inloggningar för Bots | Inloggningar för Bottar | one plural for Bot: Bottar |
| Most downloaded | Mest nedladdade | Mest hämtade | glossary: download = hämta |
| No Bot-to-Bot messages yet | Inga meddelanden mellan Bots än | Inga meddelanden mellan Bottar än | one plural for Bot: Bottar |
| No Bots | Inga Bots | Inga Bottar | one plural for Bot: Bottar |
| No Bots match. | Inga Bots matchar. | Inga Bottar matchar. | one plural for Bot: Bottar |
| No Codex sessions yet. Pick Codex as a Bot's coding engine, then ask the Bot to  | Inga Codex-sessioner än. Välj Codex som en Bots kodmotor och be sedan Boten starta en. | Inga Codex-sessioner än. Välj Codex som en Bottar kodmotor och be sedan Boten starta en. | one plural for Bot: Bottar |
| No Codex sessions yet. Pick Codex as a Bot's coding engine, then ask the Bot to  | (see above) | Inga Codex-sessioner än. Välj Codex som en Bottar kodningsmotor och be sedan Boten starta  | one term: kodningsmotor |
| No Google account is connected yet. Add one to let your Bots use Gmail, Calendar | Inget Google-konto är anslutet än. Lägg till ett så att dina Bots kan använda Gmail, Kalen | Inget Google-konto är anslutet än. Lägg till ett så att dina Bottar kan använda Gmail, Kal | one plural for Bot: Bottar |
| No accounts: this Bot cannot use Google. | Inga konton: den här boten kan inte använda Google. | Inga konton: den här Boten kan inte använda Google. | Bot is capitalised |
| No app is connected, so this Bot cannot browse until one is. | Ingen app är ansluten, så den här boten kan inte surfa förrän en är det. | Ingen app är ansluten, så den här Boten kan inte surfa förrän en är det. | Bot is capitalised |
| No coding session to add it to. Use "Fix in a thread" to start one on this pull  | Ingen kodningssession att lägga den i. Använd "Åtgärda i en tråd" för att starta en för de | Ingen kodsession att lägga den i. Använd "Åtgärda i en tråd" för att starta en för den här | one term: kodsession |
| No computer or coding sessions yet. | Inga dator- eller kodningssessioner än. | Inga dator- eller kodsessioner än. | one term: kodsession |
| No model yet. Bots cannot reply until you add one in Settings, Models. | Ingen modell än. Botar kan inte svara förrän du lägger till en i Inställningar, Modeller. | Ingen modell än. Bottar kan inte svara förrän du lägger till en i Inställningar, Modeller. | one plural for Bot |
| Not connected: using the Bot's model | Inte ansluten: använder botens modell | Inte ansluten: använder Botens modell | Bot is capitalised |
| Note for the Bot | Anteckning till boten | Anteckning till Boten | Bot is capitalised |
| Note for the Bot (optional) | Anteckning till boten (valfri) | Anteckning till Boten (valfri) | Bot is capitalised |
| Nothing is connected yet, so your Bots can't reply. Sign in to Claude or ChatGPT | Inget är anslutet än, så dina botar kan inte svara. Logga in på Claude eller ChatGPT nedan | Inget är anslutet än, så dina Bottar kan inte svara. Logga in på Claude eller ChatGPT neda | one plural for Bot, capitalised like the glossary term |
| Notify me about coding sessions | Notifiera mig om kodningssessioner | Notifiera mig om kodsessioner | one term: kodsession |
| Off by default. Runs at startup, when you change a rule and every hour. Removes  | Av som standard. Körs vid start, när du ändrar en regel och varje timme. Tar bort en sessi | Av som standard. Körs vid start, när du ändrar en regel och varje timme. Tar bort en sessi | glossary: worktree |
| Off for every Bot | Av för alla botar | Av för alla Bottar | one plural for Bot, capitalised like the glossary term |
| Off for the whole app. Turn it on here before a Bot can use it. | Av för hela appen. Aktivera det här innan en bot kan använda det. | Av för hela appen. Aktivera det här innan en Bot kan använda det. | Bot is capitalised |
| Off: coding sessions use only the project's own Claude Code setup (project MCP s | Av: kodningssessioner använder bara projektets egen Claude Code-konfiguration (projektets  | Av: kodsessioner använder bara projektets egen Claude Code-konfiguration (projektets MCP-s | one term: kodsession |
| Older messages fold into summaries the Bot writes. On by default for non-Anthrop | Äldre meddelanden viks ihop till sammanfattningar som boten skriver. På som standard för m | Äldre meddelanden viks ihop till sammanfattningar som Boten skriver. På som standard för m | Bot is capitalised |
| On each Bot › {tab} | På varje bot › {tab} | På varje Bot › {tab} | Bot is capitalised |
| Once Bots together spend this much in a day, they stop (or you get a warning, be | När botar tillsammans har spenderat så mycket på en dag stoppas de (eller så får du en var | När Bottar tillsammans har spenderat så mycket på en dag stoppas de (eller så får du en va | one plural for Bot, capitalised like the glossary term |
| One panel width for all Bots | En panelbredd för alla botar | En panelbredd för alla Bottar | one plural for Bot, capitalised like the glossary term |
| Only counts are kept in the log. Nothing here talks to a Bot or a model. | Bara antal sparas i loggen. Inget här pratar med en bot eller en modell. | Bara antal sparas i loggen. Inget här pratar med en Bot eller en modell. | Bot is capitalised |
| Only when nothing would be lost: a worktree with uncommitted changes, unpushed c | Bara när inget går förlorat: ett arbetsträd med ocommittade ändringar, opushade commits el | Bara när inget går förlorat: en worktree med ocommittade ändringar, opushade commits eller | glossary: worktree |
| Open a coding session first | Öppna först en kodningssession | Öppna först en kodsession | one term: kodsession |
| Open on the Bot’s screen | Öppna på botens skärm | Öppna på Botens skärm | Bot is capitalised |
| Open the Bot's screen | Öppna botens skärm | Öppna Botens skärm | Bot is capitalised |
| Open what the Bot saw | Öppna vad boten såg | Öppna vad Boten såg | Bot is capitalised |
| Opens a small box from any app to message a Bot. | Öppnar en liten ruta från vilken app som helst för att skicka meddelande till en bot. | Öppnar en liten ruta från vilken app som helst för att skicka meddelande till en Bot. | Bot is capitalised |
| Opens the page on the Bot's screen so you can sign in yourself. | Öppnar sidan på botens skärm så att du kan logga in själv. | Öppnar sidan på Botens skärm så att du kan logga in själv. | Bot is capitalised |
| Operate the Bot's screen | Styr botens skärm | Styr Botens skärm | Bot is capitalised |
| Operate the Bot's screen? | Styra botens skärm? | Styra Botens skärm? | Bot is capitalised |
| Optional. Connect what you want Bots to use now. When something later needs an a | Valfritt. Anslut det du vill att botar ska använda nu. När något senare behöver en app frå | Valfritt. Anslut det du vill att Bottar ska använda nu. När något senare behöver en app fr | one plural for Bot, capitalised like the glossary term |
| Optional. Connect what you want Bots to use now. When something later needs an a | (see above) | Valfritt. Anslut det du vill att Bottar ska använda nu. När något senare behöver en app fr | Bot is capitalised |
| Pages a Bot shows in the chat: as wide as the chat, wider, or the full pane. | Sidor som en bot visar i chatten: lika breda som chatten, bredare eller hela panelen. | Sidor som en Bot visar i chatten: lika breda som chatten, bredare eller hela panelen. | Bot is capitalised |
| Pair your phone to get Bots in your pocket. | Para din telefon för att ha botar i fickan. | Para din telefon för att ha Bottar i fickan. | one plural for Bot, capitalised like the glossary term |
| Pick a coding engine first: each engine lists its own models. | Välj först en kodmotor: varje motor har sina egna modeller. | Välj först en kodningsmotor: varje motor har sina egna modeller. | one term: kodningsmotor |
| Reading is local: texts reach the server only as results to Bots you enabled. | Läsningen sker lokalt: texter når servern bara som resultat till Bots du har aktiverat. | Läsningen sker lokalt: texter når servern bara som resultat till Bottar du har aktiverat. | one plural for Bot: Bottar |
| Remove a session's worktree once its pull request is merged or closed. Uncommitt | Ta bort en sessions arbetsträd när dess pull request har slagits ihop eller stängts. Arbet | Ta bort en sessions worktree när dess pull request har slagits ihop eller stängts. Arbete  | glossary: worktree |
| Remove downloaded runtime | Ta bort nedladdad körmiljö | Ta bort hämtad körmiljö | glossary: download = hämta |
| Removes files left behind by deleted Bots. Other Docker data is never touched. | Tar bort filer som lämnats kvar av raderade Bots. Annan Docker-data berörs aldrig. | Tar bort filer som lämnats kvar av raderade Bottar. Annan Docker-data berörs aldrig. | one plural for Bot: Bottar |
| Removes the skill and turns it off for every Bot. | Tar bort färdigheten och stänger av den för alla Bots. | Tar bort färdigheten och stänger av den för alla Bottar. | one plural for Bot: Bottar |
| Restart to finish. Bots that are working stop and pick up again after the restar | Starta om för att slutföra. Bots som arbetar stoppas och fortsätter efter omstarten. | Starta om för att slutföra. Bottar som arbetar stoppas och fortsätter efter omstarten. | one plural for Bot: Bottar |
| Runs coding sessions with your own Codex sign-in. Every shell command and file c | Kör kodsessioner med din egen Codex-inloggning. Varje shell-kommando och filändring väntar | Kör kodsessioner med din egen Codex-inloggning. Varje skalkommando och filändring väntar f | one term: skalkommando |
| Runs coding sessions with your own Codex sign-in. Pick it as a coding engine abo | Kör kodsessioner med din egen Codex-inloggning. Välj den som kodmotor ovan eller i en Bots | Kör kodsessioner med din egen Codex-inloggning. Välj den som kodmotor ovan eller i en Bott | one plural for Bot: Bottar |
| Runs coding sessions with your own Codex sign-in. Pick it as a coding engine abo | (see above) | Kör kodsessioner med din egen Codex-inloggning. Välj den som kodningsmotor ovan eller i en | one term: kodningsmotor |
| Runs coding sessions with your own Cursor sign-in, through Cursor's SDK. Tabs as | Kör kodsessioner med din egen Cursor-inloggning, via Cursors SDK. Tabs frågar före varje k | Kör kodsessioner med din egen Cursor-inloggning, via Cursors SDK. Tabs frågar före varje k | one plural for Bot: Bottar |
| Runs coding sessions with your own Cursor sign-in, through Cursor's SDK. Tabs as | (see above) | Kör kodsessioner med din egen Cursor-inloggning, via Cursors SDK. Tabs frågar före varje k | one term: kodningsmotor |
| Search Bots | Sök bland Bots | Sök bland Bottar | one plural for Bot: Bottar |
| Search, open a file or a Bot's screen | Sök, öppna en fil eller en Bots skärm | Sök, öppna en fil eller en Bottar skärm | one plural for Bot: Bottar |
| Send to a Bot’s workspace | Skicka till en Bots arbetsyta | Skicka till en Bottar arbetsyta | one plural for Bot: Bottar |
| Serving: which Tabs server holds your chats and runs your Bots. Switching restar | Serverval: vilken Tabs-server som håller dina chattar och kör dina Bots. Byte startar om a | Serverval: vilken Tabs-server som håller dina chattar och kör dina Bottar. Byte startar om | one plural for Bot: Bottar |
| Settle idle sessions after | Avsluta overksamma sessioner efter | Avsluta inaktiva sessioner efter | overksam is stilted |
| Share with every Bot | Dela med alla Bots | Dela med alla Bottar | one plural for Bot: Bottar |
| Shared with every Bot | Delat med alla Bots | Delat med alla Bottar | one plural for Bot: Bottar |
| Shell commands, pushes, web and edits outside the worktree or to sensitive files | Shell-kommandon, pushar, webben och ändringar utanför worktreet eller i känsliga filer (.g | Skalkommandon, pushar, webben och ändringar utanför worktreet eller i känsliga filer (.git | one term: skalkommando |
| Shell task | Shell-uppgift | Skaluppgift | one term |
| Show each Bot's name under its icon in the sidebar (⌘B shows or hides it). Pinne | Visa varje Bots namn under dess ikon i sidofältet (⌘B visar eller döljer det). Fästa webbp | Visa varje Bottar namn under dess ikon i sidofältet (⌘B visar eller döljer det). Fästa web | one plural for Bot: Bottar |
| Spread new coding sessions across computers | Fördela nya kodningssessioner över datorer | Fördela nya kodsessioner över datorer | one term: kodsession |
| Start coding session | Starta kodningssession | Starta kodsession | one term: kodsession |
| Start or steer a coding session on your computer | Starta eller styr en kodningssession på din dator | Starta eller styr en kodsession på din dator | one term: kodsession |
| Start or steer a coding session on your computer? | Starta eller styr en kodningssession på din dator? | Starta eller styr en kodsession på din dator? | one term: kodsession |
| Started coding session {title} | Startade kodningssessionen {title} | Startade kodsessionen {title} | one term: kodsession |
| Starts the CLI ahead of time. It sits idle until you send a message. | Startar CLI:n i förväg. Den står overksam tills du skickar ett meddelande. | Startar CLI:n i förväg. Den står inaktiv tills du skickar ett meddelande. | overksam is stilted |
| Stop all Bots | Stoppa alla Bots | Stoppa alla Bottar | one plural for Bot: Bottar |
| Stop it or wait until it is idle | Stoppa den eller vänta tills den är overksam | Stoppa den eller vänta tills den är inaktiv | overksam is stilted |
| Stop it, or wait until it is idle, to move it to another project | Stoppa den, eller vänta tills den är overksam, för att flytta den till ett annat projekt | Stoppa den, eller vänta tills den är inaktiv, för att flytta den till ett annat projekt | overksam is stilted |
| Stops every Bot, denies waiting approvals and pauses routines. | Stoppar alla Bots, nekar väntande godkännanden och pausar rutiner. | Stoppar alla Bottar, nekar väntande godkännanden och pausar rutiner. | one plural for Bot: Bottar |
| Stops macOS suspending Tabs while a Bot or coding session is working. A closed l | Hindrar macOS från att försätta Tabs i vila medan en Bot eller kodningssession arbetar. Et | Hindrar macOS från att försätta Tabs i vila medan en Bot eller kodsession arbetar. Ett stä | one term: kodsession |
| Switch a server or a skill on or off for a single coding session. This changes o | Slå på eller av en server eller en färdighet för en enskild kodningssession. Det ändrar ba | Slå på eller av en server eller en färdighet för en enskild kodsession. Det ändrar bara de | one term: kodsession |
| Switch branches when the session is idle. | Byt gren när sessionen är overksam. | Byt gren när sessionen är inaktiv. | overksam is stilted |
| The computer the server runs on: where Bots run work by default | Datorn som servern körs på: där Bots kör arbete som standard | Datorn som servern körs på: där Bottar kör arbete som standard | one plural for Bot: Bottar |
| The model this engine's CLI uses for this Bot's coding sessions, from the models | Modellen som den här motorns CLI använder för den här Botens kodningssessioner, bland de m | Modellen som den här motorns CLI använder för den här Botens kodsessioner, bland de modell | one term: kodsession |
| The same limit for every Bot. Each Bot's settings show it. | Samma gräns för alla Bots. Varje Bots inställningar visar den. | Samma gräns för alla Bottar. Varje Bottar inställningar visar den. | one plural for Bot: Bottar |
| Then choose which Bots use it in {apps}. | Välj sedan vilka Bots som använder det i {apps}. | Välj sedan vilka Bottar som använder det i {apps}. | one plural for Bot: Bottar |
| This page is a file in Tabs, so a Bot’s browser cannot open it. Use Ask instead. | Den här sidan är en fil i Tabs, så en Bots webbläsare kan inte öppna den. Använd Fråga i s | Den här sidan är en fil i Tabs, så en Bottar webbläsare kan inte öppna den. Använd Fråga i | one plural for Bot: Bottar |
| Today at | Idag kl. | I dag kl. | i dag / i morgon / i går throughout |
| Tomorrow at | Imorgon kl. | I morgon kl. | same |
| Turned off: Cursor is not offered as a coding engine. | Avstängd: Cursor erbjuds inte som kodmotor. | Avstängd: Cursor erbjuds inte som kodningsmotor. | one term: kodningsmotor |
| Turned off: Grok is not offered as a coding engine. | Avstängd: Grok erbjuds inte som kodmotor. | Avstängd: Grok erbjuds inte som kodningsmotor. | one term: kodningsmotor |
| Unload the speech model when idle | Frigör talmodellen när den är overksam | Frigör talmodellen när den är inaktiv | overksam is stilted |
| Use the Cursor SDK for coding sessions | Använd Cursor SDK för kodningssessioner | Använd Cursor SDK för kodsessioner | one term: kodsession |
| Used by every Bot that doesn't have its own model. Change a Bot's own model in i | Används av varje Bot som inte har en egen modell. Ändra en Bots egen modell i dess inställ | Används av varje Bot som inte har en egen modell. Ändra en Bottar egen modell i dess instä | one plural for Bot: Bottar |
| When a coding session hits its usage limit | När en kodningssession når sin användningsgräns | När en kodsession når sin användningsgräns | one term: kodsession |
| When a coding session you started finishes | När en kodningssession du startat blir klar | När en kodsession du startat blir klar | one term: kodsession |
| Where a Bot's screen and files live. | Var en Bots skärm och filer finns. | Var en Bottar skärm och filer finns. | one plural for Bot: Bottar |
| Whether a Bot may run commands on the computer you are using. Each paired comput | Om en Bot får köra kommandon på datorn du använder. Varje ihopkopplad dator, även servern, | Om en Bot får köra kommandon på datorn du använder. Varje parkopplad dator, även servern,  | one term: parkopplad |
| Which CLI runs your Bots' coding sessions. A Bot can pick its own in its setting | Vilket CLI som kör dina Bots kodsessioner. En Bot kan välja sitt eget i sina inställningar | Vilket CLI som kör dina Bottar kodsessioner. En Bot kan välja sitt eget i sina inställning | one plural for Bot: Bottar |
| Yesterday | Igår | I går | same |
| Your main profile, the one Bots work with | Din huvudprofil, den som Bots arbetar med | Din huvudprofil, den som Bottar arbetar med | one plural for Bot: Bottar |
| paired but has not connected. On that computer, | ihopkopplad men har inte anslutit. På den datorn, | parkopplad men har inte anslutit. På den datorn, | one term: parkopplad |
| paired. Waiting for it to connect… | ihopkopplad. Väntar på att den ansluter… | parkopplad. Väntar på att den ansluter… | one term: parkopplad |
| {n} Bots are still working. Quit anyway? | {"one":"En Bot arbetar fortfarande. Avsluta ändå?","other":"{n} Bots arbetar fortfarande.  | {"one":"En Bot arbetar fortfarande. Avsluta ändå?","other":"{n} Bottar arbetar fortfarande | one plural for Bot: Bottar |
| {v0} It is the same for every Bot and is changed in {spending}. | {v0} Den är densamma för alla Bots och ändras i {spending}. | {v0} Den är densamma för alla Bottar och ändras i {spending}. | one plural for Bot: Bottar |
| {v0} · {v1} of {v2} (today {v3} of {v4}) | {v0} · {v1} av {v2} (idag {v3} av {v4}) | {v0} · {v1} av {v2} (i dag {v3} av {v4}) | same |
