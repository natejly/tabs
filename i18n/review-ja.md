# ja review

Reviewer pass over /Users/natejly/Desktop/personal-agent/audit-1219/i18n/out/ja/c01-c11.json (4,950 keys). All 11 chunks pass tools/check.mjs ("OK 450 keys (ja)").

## How it was reviewed

- Consistency: for every glossary term in glossary-ja.json, found the English keys that contain it and compared the Japanese (scripted match, then read every miss). Most terms were already uniform; the fixes are listed below.
- Accuracy and naturalness: read every non-identical entry's key and Japanese in order across all 11 chunks (about 4,830 entries), read the code context of every ambiguous short key (Lock, Share, Allowed, Compact, Persistence, Speech, Reclaim, Dismissed, Disabled and others), and read about 70 long help texts in full, spread over all chunks.
- Plural entries: ja needs only the `other` form; all 22 are in that shape and unchanged.
- Formality: every sentence is polite (です/ます); nothing needed changing.

## Decisions worth knowing

- Mistranslation found: two pairs had swapped values ("Trust this project" / "Trusted sites", and "No Bots in this crew yet..." / "No Bots match."). Both fixed.
- Glossary terms applied: Crew (was クルー), Keychain (was キーチェーン, kept English per glossary), アーティファクト (was 成果物), イシュー (was Issue), デフォルト (was 既定 / 初期設定), settled = 完了済み (was 対応済み), アップデート for app updates, 取り消す for Undo, 推論レベル for Effort, スマートフォン for phones (電話 only means a phone call), 文字起こし for transcript, ミーティング for meeting.
- Not applied: the glossary asks for 取り除く for "remove"; 36 of 40 "Remove" entries use 削除 (Apple's own wording for Remove). I changed only the three that remove an item from a list or group without deleting data ("Remove from list / group / merge queue") and left the rest on 削除.
- Spelling style follows Apple (no trailing long-vowel mark: サーバ, フォルダ, ブラウザ, フィルタ, プロバイダ, ユーザ, エディタ, シミュレータ, ウインドウ), as the glossary already does. Chunks mixed both forms.
- Left as is on purpose: "Speech" = スピーチ (the macOS Edit > Speech submenu, correct), "Preferences" = 環境設定 vs "Settings" = 設定 (different menu entries), "Bare" = ベア (CLI mode name), mixed 新規タブ / 新しいウインドウ (both Apple wording).

## Changes: wording and terminology

| English key | Before | After | Why |
|---|---|---|---|
| Brings your own Chrome browsing into Tabs. Bots never get it: it stays on this Mac, in thi… | …みます。Bot には渡されず、この Mac のこの App 内にとどまります。macOS が Chrome のデータ（Cookie とパスワード）への Keychain アクセスを求めます。 | …みます。Bot には渡されず、この Mac のこのアプリ内にとどまります。macOS が Chrome のデータ(Cookie とパスワード)への Keychain アクセスを求めます。 | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else; Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Device pools (Labs) | デバイスプール (Labs) | デバイスプール(ラボ) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles); Labs term |
| No project (a fresh scratch folder) | プロジェクトなし (新しい作業用フォルダ) | プロジェクトなし(新しいスクラッチフォルダ) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles); Glossary scratch folder = スクラッチフォルダ (was 作業用フォルダ) |
| Phone access (Tailscale) | 電話からのアクセス (Tailscale) | スマートフォンからのアクセス(Tailscale) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles); Same |
| Trust this project | 信頼済みのサイト | このプロジェクトを信頼 | Swapped with "Trusted sites": the menu item to trust a project was labelled "trusted sites" |
| Trusted sites | このプロジェクトを信頼 | 信頼済みのサイト | Swapped with "Trust this project" |
| Settled | 対応済み | 完了済み | Glossary: settled = 完了済み (was 対応済み, which means "handled") |
| SnapShots capture another app's window on macOS. They are not available on this system. | SnapShot は macOS で他の App のウィンドウをキャプチャします。このシステムでは利用できません。 | SnapShot は macOS で他のアプリのウインドウをキャプチャします。このシステムでは利用できません。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both; Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Start the window title with the chat's status, like Needs approval, and its name, so a scr… | ウィンドウのタイトルを、「承認が必要」などチャットの状態と名前で始めます。App を切り替えたときにスクリーンリーダーが最初に読み上げます。タスクバーや画面共有にも表示されます。 | ウインドウのタイトルを、「承認が必要」などチャットの状態と名前で始めます。アプリを切り替えたときにスクリーンリーダーが最初に読み上げます。タスクバーや画面共有にも表示されます。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both; Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Can't reach the Tabs server. Is the app running? | Tabs サーバに接続できません。App は起動していますか？ | Tabs サーバに接続できません。アプリは起動していますか? | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog; Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Tabs is your default browser. Links from other apps open as a Browser tab on your open cha… | Tabs は既定のブラウザです。他の App からのリンクは、開いているチャットにブラウザタブとして開きます。 | Tabs はデフォルトのブラウザです。他のアプリからのリンクは、開いているチャットにブラウザタブとして開きます。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog; Glossary: default = デフォルト (was 既定) |
| Tabs keeps chats, files and keys on your computer. Only what you send to a model provider … | Tabs はチャット、ファイル、キーをお使いのコンピュータに保管します。選んだモデルプロバイダに送った内容だけが外に出ます。iPhone App は「接続」からこの Mac とペアリングします。 | Tabs はチャット、ファイル、キーをお使いのコンピュータに保管します。選んだモデルプロバイダに送った内容だけが外に出ます。iPhone アプリは「接続」からこの Mac とペアリングします。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Tabs {v0} (restarts the app) | Tabs {v0}(App を再起動します) | Tabs {v0}(アプリを再起動します) | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Talk mode needs the Tabs desktop app | トークモードには Tabs デスクトップ App が必要です | トークモードには Tabs デスクトップアプリが必要です | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Text in the boxes below and slide order can be changed here; layout, images and charts are… | 下のボックス内のテキストとスライドの順序はここで変更できます。レイアウト、画像、グラフはここでは表示のみです。完全に編集するには「デフォルトの App で開く」を使います。保存のたびに新しいバージョンになります。 | 下のボックス内のテキストとスライドの順序はここで変更できます。レイアウト、画像、グラフはここでは表示のみです。完全に編集するには「デフォルトのアプリで開く」を使います。保存のたびに新しいバージョンになります。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Text, bold, italic and headings can be edited here, in place; layout, tables, pictures, li… | テキスト、太字、斜体、見出しはここでその場で編集できます。レイアウト、表、画像、リンク、フィールドは変更されません。保存のたびに新しいバージョンになります。それ以外は「デフォルトの App で開く」を使います。 | テキスト、太字、斜体、見出しはここでその場で編集できます。レイアウト、表、画像、リンク、フィールドは変更されません。保存のたびに新しいバージョンになります。それ以外は「デフォルトのアプリで開く」を使います。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| The 1Password CLI (op) is not installed or not signed in. Install it and turn on its deskt… | 1Password CLI(op)がインストールされていないか、サインインしていません。インストールして、デスクトップ App との連携をオンにしてください。 | 1Password CLI(op)がインストールされていないか、サインインしていません。インストールして、デスクトップアプリとの連携をオンにしてください。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| The Tabs browser is a separate Chrome that only {name} uses, with its own profile. It is o… | Tabs ブラウザは {name} だけが使う専用の Chrome で、独自のプロファイルを持ちます。App でオンにするまでオフで、公開サイトしか開きません。 | Tabs ブラウザは {name} だけが使う専用の Chrome で、独自のプロファイルを持ちます。アプリでオンにするまでオフで、公開サイトしか開きません。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| The app restarted while the Bot was working. That turn was interrupted and is waiting for … | Bot の作業中に App が再起動しました。そのターンは中断され、あなたの対応を待っています。 | Bot の作業中にアプリが再起動しました。そのターンは中断され、あなたの対応を待っています。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| The app restarted while the Bot was working. That turn was interrupted; the Bot is picking… | Bot の作業中に App が再起動しました。そのターンは中断され、Bot が再開しています。 | Bot の作業中にアプリが再起動しました。そのターンは中断され、Bot が再開しています。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| The app tried to navigate away, so its view was stopped. | App が別のページに移動しようとしたため、そのビューを停止しました。 | アプリが別のページに移動しようとしたため、そのビューを停止しました。 | Consistency: "App" next to Japanese text became アプリ like the rest of the catalog |
| Ask before a Bot or crew is deleted from the sidebar menu. Off deletes at once. | Bot またはクルーをサイドバーのメニューから削除する前に確認します。オフにするとすぐに削除されます。 | Bot または Crew をサイドバーのメニューから削除する前に確認します。オフにするとすぐに削除されます。 | Glossary: Crew stays in English (was クルー) |
| Asking you: {text} (answer it in the crew chat) | 質問されています: {text} (クルーのチャットで回答してください) | 質問されています: {text} (Crew のチャットで回答してください) | Glossary: Crew stays in English (was クルー) |
| Mention a Bot or crew | Bot またはクルーをメンションする | Bot または Crew をメンションする | Glossary: Crew stays in English (was クルー) |
| New crew | 新しいクルー | 新しい Crew | Glossary: Crew stays in English (was クルー) |
| New crew… | 新しいクルー… | 新しい Crew… | Glossary: Crew stays in English (was クルー) |
| No Bots match. | このクルーにはまだ Bot がいません。下から追加してください。 | 一致する Bot がありません。 | Glossary: Crew stays in English (was クルー); Swapped with "No Bots in this crew yet." |
| Say something and the crew answers. | 話しかけるとクルーが答えます。 | 話しかけると Crew が答えます。 | Glossary: Crew stays in English (was クルー) |
| Show the tools a Bot runs in Bot and Crew chats. Off keeps just the messages, files and ap… | Bot とクルーのチャットで、Bot が実行するツールを表示します。オフにすると、メッセージ、ファイル、承認のみになります。 | Bot と Crew のチャットで、Bot が実行するツールを表示します。オフにすると、メッセージ、ファイル、承認のみになります。 | Glossary: Crew stays in English (was クルー) |
| {v0} and its crew seats move to {v1}. Then {name} is archived. | {v0} とそのクルーの席は {v1} に移ります。その後、{name} はアーカイブされます。 | {v0} とその Crew の席は {v1} に移ります。その後、{name} はアーカイブされます。 | Glossary: Crew stays in English (was クルー) |
| Artifacts | 成果物 | アーティファクト | Glossary: artifact = アーティファクト (was 成果物) |
| No artifacts for this revision. | このリビジョンの成果物はありません。 | このリビジョンのアーティファクトはありません。 | Glossary: artifact = アーティファクト (was 成果物) |
| Issue trackers | Issue トラッカー | イシュートラッカー | Glossary: issue = イシュー (some entries kept Latin "Issue") |
| Issues | Issue | イシュー | Glossary: issue = イシュー (some entries kept Latin "Issue") |
| Open issues | Issue を開く | イシューを開く | Glossary: issue = イシュー (some entries kept Latin "Issue") |
| Search issues | Issue を検索 | イシューを検索 | Glossary: issue = イシュー (some entries kept Latin "Issue") |
| The computer the server runs on: where Bots run work by default | サーバが動作するコンピュータ: Bot が既定で作業を実行する場所 | サーバが動作するコンピュータ: Bot がデフォルトで作業を実行する場所 | Glossary: default = デフォルト (was 既定) |
| The default coding engine is {v0}. A Bot can pick its own in its settings. | 既定のコーディングエンジンは {v0} です。Bot は設定で独自のエンジンを選べます。 | デフォルトのコーディングエンジンは {v0} です。Bot は設定で独自のエンジンを選べます。 | Glossary: default = デフォルト (was 既定) |
| The message box. 15 px is the default. | メッセージ欄。既定は 15 px です。 | メッセージ欄。デフォルトは 15 px です。 | Glossary: default = デフォルト (was 既定) |
| The order of project folders when sessions are grouped by project: by last activity (defau… | プロジェクトごとにセッションをグループ化したときのフォルダの順序: 最後のアクティビティ順(既定)、作成順、または独自の順(各フォルダのメニューに「上へ移動」「下へ移動」があり、このコンピュータに保存されます)。 | プロジェクトごとにセッションをグループ化したときのフォルダの順序: 最後のアクティビティ順(デフォルト)、作成順、または独自の順(各フォルダのメニューに「上へ移動」「下へ移動」があり、このコンピュータに保存されます)。 | Glossary: default = デフォルト (was 既定) |
| No Bots in this crew yet. Add one below. | 一致する Bot がありません。 | この Crew にはまだ Bot がいません。下から追加してください。 | Swapped with "No Bots match." (each had the other one's text) |
| A brief white flash over the captured window. | 取り込んだウインドウに、一瞬白い閃光が走ります。 | 取り込んだウインドウが一瞬白く光ります。 | Natural wording (閃光 is too dramatic for a UI flash) |
| Ambition | 意欲 | 積極性 | 意欲 reads as motivation; this setting is how far the Bot goes beyond the literal ask |
| Any checks | あらゆるチェック | すべてのチェック | あらゆる is stiff as a filter option |
| Any review state | あらゆるレビュー状態 | すべてのレビュー状態 | Same, filter option |
| Any scope | あらゆるスコープ | すべてのスコープ | Same, filter option |
| Any tracker | あらゆるトラッカー | すべてのトラッカー | Same, filter option |
| Any local file, ignored ones too | 無視されたものも含む、あらゆるローカルファイル | 無視されたものも含む、すべてのローカルファイル | Same, filter option |
| Allowed | 許可 | 許可する | Was 許可 (same as the button "Allow"); it is the Yes option opposed to "Not allowed" (許可しない) |
| Check for updates | 更新を確認 | アップデートを確認 | Glossary: software update = アップデート (macOS wording) |
| Copy update command | 更新コマンドをコピー | アップデートコマンドをコピー | Glossary: アップデート |
| It is a development build. Build or install a new copy to update. | これは開発ビルドです。更新するには、新しいコピーをビルドまたはインストールしてください。 | これは開発ビルドです。アップデートするには、新しいコピーをビルドまたはインストールしてください。 | Glossary: アップデート |
| Update | 更新 | アップデート | Glossary: アップデート (app update) |
| Update all | すべて更新 | すべてアップデート | Glossary: アップデート |
| Update available | 更新があります | アップデートがあります | Glossary: アップデート (macOS: アップデートがあります) |
| Update now | 今すぐ更新 | 今すぐアップデート | Glossary: アップデート |
| Update track | 更新トラック | アップデートトラック | Glossary: アップデート |
| Update goal | 目標を更新 | ゴールを更新 | Glossary: goal term is ゴール (was 目標) |
| Exit full screen | 全画面表示を終了 | フルスクリーンを解除 | Same as "Exit Full Screen": macOS wording, avoid a second phrase |
| Fork from this response | この応答からフォーク | この応答から分岐 | Consistent with "Fork from here" = ここから分岐 |
| Hard Reload | ハードリロード | 強制再読み込み | Same term as "Hard reload"; ハードリロード is a different phrase for the same command |
| Empty cache and hard reload | キャッシュを空にしてハードリロード | キャッシュを空にして強制再読み込み | Same term |
| Import | インポート | 読み込む | Glossary: import = 読み込む (verb); the catalog uses 読み込む for every other Import action |
| Imported | インポート済み | 読み込み済み | Glossary: 読み込む |
| Re-import | 再読み込み | もう一度読み込む | 再読み込み means "reload"; matches "Import again" |
| Re-import logins? | ログイン情報を再読み込みしますか? | ログイン情報をもう一度読み込みますか? | Same |
| Labs | 試験的機能 | ラボ | One name for the section (Settings > ラボ, Back to ラボ); 試験的機能 and raw "Labs" were mixed |
| Fast worktree checkout (Labs) | 高速ワークツリーチェックアウト(Labs) | 高速ワークツリーチェックアウト(ラボ) | Labs term |
| Model and effort | モデルと思考量 | モデルと推論レベル | Effort = 推論レベル everywhere (was 思考量 / エフォート) |
| Show the effort as its name or as level bars. | エフォートを名前またはレベルバーで表示します。 | 推論レベルを名前またはレベルバーで表示します。 | Effort = 推論レベル (was エフォート) |
| Takes a reasoning effort setting | 推論の強度の設定に対応 | 推論レベルの設定に対応 | Effort = 推論レベル |
| Lock | 鍵 | ロック | Icon button that locks the screen; 鍵 means "key" |
| Share | 割合 | 共有 | File Share button; 割合 ("ratio") was wrong |
| Persistence | 保持 | 粘り強さ | Matches the help text 粘り強く; 保持 means "retention" |
| Enabled | オン | 有効 | Badge on a plugin: 有効/無効 pair (オン/オフ is for switches) |
| Disabled | オフ | 無効 | Badge on a plugin: 有効/無効 pair |
| Compact | 圧縮 | コンパクト | Display-density / collapse option; 圧縮 means compressing data |
| Reclaim | 回収 | 容量を解放 | Storage action; 回収 sounds like recycling goods |
| Open with | プログラムから開く | このアプリで開く | プログラムから開く is Windows wording; Apple says このアプリケーションで開く |
| Settle | 対応済みにする | 完了済みにする | Glossary: settled = 完了済み (was 対応済み) |
| Set up in Settings | 設定で設定 | 設定でセットアップ | 設定で設定 repeated the word |
| New Claude Code sessions compact at this many tokens; Off leaves it to Claude Code. | 新しい Claude Code セッションは、このトークン数でコンパクト化されます。オフの場合は Claude Code に任せます。 | 新しい Claude Code セッションは、このトークン数で圧縮されます。オフにすると Claude Code に任せます。 | Was コンパクト化, a term used nowhere else (圧縮 everywhere) |
| Remove from list | リストから削除 | リストから取り除く | Glossary: remove from a list without deleting data = 取り除く |
| Remove from group | グループから削除 | グループから取り除く | Glossary: 取り除く |
| Remove from merge queue | マージキューから削除 | マージキューから取り除く | Glossary: 取り除く |
| Rendered | レンダリング済み | 描画済み | Matches 描画中 used for "Rendering ..." |
| Reopen | 再オープン | 再度開く | 再オープン is a katakana mix; plain wording |
| Run only when I click (default) | クリックしたときだけ実行(初期設定) | クリックしたときだけ実行(デフォルト) | Glossary default = デフォルト (was 初期設定) |
| Save audio as… | オーディオを別名で保存… | 音声を別名で保存… | Catalog says 音声 for audio |
| Save video as… | ビデオを別名で保存… | 動画を別名で保存… | Same word as "Save video" (動画); was ビデオ |
| Transcript | トランスクリプト | 文字起こし | Glossary: transcript = 文字起こし (was トランスクリプト) |
| Volume: {volume} | ボリューム: {volume} | 音量: {volume} | 音量 is the macOS term |
| Write enhanced notes when a meeting ends | 会議の終了時に拡張メモを書く | ミーティングの終了時に拡張メモを書く | Glossary: meeting = ミーティング (was 会議) |
| lineage | 系統 | 系譜 | Same |
| automations | オートメーション | 自動化 | Same as "Automations" = 自動化 |
| linked-issues | リンクされた項目 | リンクされたイシュー | Was リンクされた項目; it is the linked issues |
| Phone access | 電話からのアクセス | スマートフォンからのアクセス | Phones are スマートフォン everywhere else; 電話 means a phone call |
| Phone alerts | 電話への通知 | スマートフォンへの通知 | Same |
| Remove your phone address? | 電話のアドレスを削除しますか? | スマートフォンのアドレスを削除しますか? | Same |
| Fallback model | フォールバックモデル | 予備のモデル | Same wording as "Fallback coding model" |
| Undo | 元に戻す | 取り消す | Glossary: undo = 取り消す (Apple); 元に戻す is used for Revert |
| Run gh on a paired computer that is signed in to GitHub, so this one needs no sign-in. Cre… | GitHub にサインイン済みのペアリングしたコンピュータで gh を実行するため、このコンピュータではサインインが不要です。認証情報はそのコンピュータに残ります。初期設定ではオフです。 | GitHub にサインイン済みのペアリングしたコンピュータで gh を実行するため、このコンピュータではサインインが不要です。認証情報はそのコンピュータに残ります。デフォルトではオフです。 | Glossary: default = デフォルト (was 初期設定) |
| Keychain on {server} | {server}のキーチェーン | {server} の Keychain | Glossary: Keychain stays in English (was キーチェーン); Trailing space left by the Keychain replacement |
| Only that site’s cookies are shared, never your passwords. Sites that can move money are n… | そのサイトの Cookie のみが共有され、パスワードは共有されません。お金を動かせるサイトは一覧に表示されません。Chrome がキーチェーンへのアクセスを求めることがあります。 | そのサイトの Cookie のみが共有され、パスワードは共有されません。お金を動かせるサイトは一覧に表示されません。Chrome が Keychain へのアクセスを求めることがあります。 | Glossary: Keychain stays in English (was キーチェーン) |
| With the keychain, you can't open these backups if {server} is lost, so a passphrase is sa… | キーチェーンでは、{server} を失うとこれらのバックアップを開けなくなるため、パスフレーズのほうが安全です。 | Keychain では、{server} を失うとこれらのバックアップを開けなくなるため、パスフレーズのほうが安全です。 | Glossary: Keychain stays in English (was キーチェーン) |
| Issues of your coding projects (GitHub, GitLab, Forgejo, Azure DevOps) use the command lin… | …を使います。Linear と Jira は、ここに保存されディスク上で封印されたキーまたはトークン、または 1Password … | …を使います。Linear と Jira は、ここに暗号化して保存したキーまたはトークン、または 1Password … | "sealed on disk" read as 封印; it means encrypted at rest |

## Changes: punctuation, spacing, spelling style (mechanical, applied to every matching entry)

| English key | Before | After | Why |
|---|---|---|---|
| Arguments, one per line | 引数（1 行に 1 つ） | 引数(1 行に 1 つ) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Audio goes to the transcription engine chosen in Settings (local whisper.cpp by default, O… | 音声は設定で選んだ文字起こしエンジン（デフォルトはローカルの whisper.cpp、選べば OpenAI）に送られ、文字起こしはサーバのホストに保存されます。 | 音声は設定で選んだ文字起こしエンジン(デフォルトはローカルの whisper.cpp、選べば OpenAI)に送られ、文字起こしはサーバのホストに保存されます。 | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Auto ({v0}) | 自動（{v0}） | 自動({v0}) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Auto-approve in the task worktree (off by default) | タスクのワークツリー内で自動承認（デフォルトはオフ） | タスクのワークツリー内で自動承認(デフォルトはオフ) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Automatic (favicon, else a monogram) | 自動（ファビコン、なければモノグラム） | 自動(ファビコン、なければモノグラム) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Automatic (matches your provider) | 自動（プロバイダに合わせる） | 自動(プロバイダに合わせる) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Background model (higher accuracy) | バックグラウンドモデル（高精度） | バックグラウンドモデル(高精度) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Background workers ({length}) | バックグラウンドワーカー（{length}） | バックグラウンドワーカ({length}) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else; Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Bearer token (optional) | Bearer トークン（任意） | Bearer トークン(任意) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Bookmark this page (⌘D) | このページをブックマーク（⌘D） | このページをブックマーク(⌘D) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Bot (⌘↑ / ⌘↓) | Bot（⌘↑ / ⌘↓） | Bot(⌘↑ / ⌘↓) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Bots browse in their own browser and never touch yours. Copy the logins you choose from yo… | …、選んだログイン情報を Chrome から Bot（またはすべての Bot）にコピーするか、ログイン済みのページを渡せます。ク… | …、選んだログイン情報を Chrome から Bot(またはすべての Bot)にコピーするか、ログイン済みのページを渡せます。ク… | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Branch (CI only) | ブランチ（CI のみ） | ブランチ(CI のみ) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Branch (all if empty) | ブランチ（空の場合はすべて） | ブランチ(空の場合はすべて) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Brief (SendUserMessage) | 簡易（SendUserMessage） | 簡易(SendUserMessage) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Budget (USD) | 予算（USD） | 予算(USD) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Built-in Google client (you can replace it) | 組み込みの Google クライアント（置き換え可能） | 組み込みの Google クライアント(置き換え可能) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| By date (default), or in collapsible project folders with six sessions each. | 日付順（デフォルト）、または折りたたみ可能なプロジェクトフォルダ（各 6 セッション）で表示します。 | 日付順(デフォルト)、または折りたたみ可能なプロジェクトフォルダ(各 6 セッション)で表示します。 | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Bypass-permissions is Claude Code's --dangerously-skip-permissions: that session runs comm… | …は承認カードなしでコマンドの実行や編集が行われます（Tabs の拒否リストは引き続き適用されます）。オンにできるのはあなただけです。Bot がこのモ… | …は承認カードなしでコマンドの実行や編集が行われます(Tabs の拒否リストは引き続き適用されます)。オンにできるのはあなただけです。Bot がこのモ… | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| CLI path (empty uses the usual one) | CLI のパス（空の場合は通常のものを使用） | CLI のパス(空の場合は通常のものを使用) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Captures (days) | キャプチャ（日数） | キャプチャ(日数) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Check out all, nested too (default) | すべてチェックアウト（ネストしたものも・デフォルト） | すべてチェックアウト(ネストしたものも・デフォルト) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Check whether sites in Browser tabs can sign in with a passkey (Touch ID). Unverified unti… | ブラウザのタブ内のサイトでパスキー（Touch ID）によるサインインができるかを確認します。署名済みビルドが出るまでは未検証です。 | ブラウザのタブ内のサイトでパスキー(Touch ID)によるサインインができるかを確認します。署名済みビルドが出るまでは未検証です。 | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Client metadata document (unverified) | クライアントメタデータドキュメント（未検証） | クライアントメタデータドキュメント(未検証) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Client secret (optional) | クライアントシークレット（任意） | クライアントシークレット(任意) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Cloud folder (iCloud, Dropbox, Drive, OneDrive) | クラウドフォルダ（iCloud、Dropbox、Drive、OneDrive） | クラウドフォルダ(iCloud、Dropbox、Drive、OneDrive) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Coding sessions reach your URL servers through a loopback address on this Mac, so a server… | …ィングセッションと共有」をオンにする必要があります（設定 > ツール）。 | …ィングセッションと共有」をオンにする必要があります(設定 > ツール)。 | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Collecting samples (one every 30 seconds)… | サンプルを収集しています（30 秒ごとに 1 件）… | サンプルを収集しています(30 秒ごとに 1 件)… | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| Comment (optional) | コメント（任意） | コメント(任意) | Punctuation: full-width parentheses (only chunk c02 used them) normalized to the ASCII style used everywhere else |
| A fresh folder of its own, no worktree | 専用の新しいフォルダ (ワークツリーなし) | 専用の新しいフォルダ(ワークツリーなし) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| A git repository or branch (new commits) | Git リポジトリまたはブランチ (新しいコミット) | Git リポジトリまたはブランチ(新しいコミット) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| A project can follow the general rules, never clean up, or use its own. Sparse checkout li… | …ークツリーでチェックアウトするフォルダを指定します (カンマ区切り、空欄 = すべて)。 | …ークツリーでチェックアウトするフォルダを指定します(カンマ区切り、空欄 = すべて)。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| A scratch folder, no project | スクラッチフォルダ (プロジェクトなし) | スクラッチフォルダ(プロジェクトなし) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| API key (pay per use) | API キー (従量課金) | API キー(従量課金) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Accepts webhooks that a relay you run kept while this computer was off, and runs them when… | …た Webhook を受け付け、復帰後に実行します (ルーティンで古いものをスキップすることもできます… | …た Webhook を受け付け、復帰後に実行します(ルーティンで古いものをスキップすることもできます… | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Account (optional) | アカウント (任意) | アカウント(任意) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Add a repo first (Claude Code › Repos). | 先にリポジトリを追加してください (Claude Code › Repos)。 | 先にリポジトリを追加してください(Claude Code › Repos)。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Add feat/, fix/ ... chosen by the background model | feat/、fix/ などを付けます (バックグラウンドモデルが選択) | feat/、fix/ などを付けます(バックグラウンドモデルが選択) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Added in front of the name of each session branch, like tabs/. | セッションブランチ名の先頭に追加されます (tabs/ など)。 | セッションブランチ名の先頭に追加されます(tabs/ など)。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Also import their 10 most recent conversations (kept as stopped, owner-only threads; nothi… | 最近の会話 10 件も読み込む (停止済みの、オーナー専用スレッドとして保持。何も実行されません) | 最近の会話 10 件も読み込む(停止済みの、オーナ専用スレッドとして保持。何も実行されません) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles); Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Always (no condition) | 常に (条件なし) | 常に(条件なし) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Any uncommitted change or new file (default) | 未コミットの変更や新しいファイルすべて (デフォルト) | 未コミットの変更や新しいファイルすべて(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Anyone with this URL can wake this routine. It only works if your server is reachable from… | …がインターネットから到達可能な場合にのみ機能します (リモートサーバ、リバースプロキシ、トンネルはご自… | …がインターネットから到達可能な場合にのみ機能します(リモートサーバ、リバースプロキシ、トンネルはご自… | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Approve (⌘↵) | 承認 (⌘↵) | 承認(⌘↵) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Arguments (one per line) | 引数 (1 行に 1 つ) | 引数(1 行に 1 つ) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Ask for each edit (default) | 編集ごとに確認 (デフォルト) | 編集ごとに確認(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Ask {name} to change this ({label}) | {name} にこれ ({label}) の変更を依頼 | {name} にこれ({label}) の変更を依頼 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Asks the Background model (Settings > Models) whether the line is a question for you. | バックグラウンドモデル (設定 > モデル) に、その行があなたへの質問かどうかを判断させます。 | バックグラウンドモデル(設定 > モデル) に、その行があなたへの質問かどうかを判断させます。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Atlassian email (leave empty for an access token) | Atlassian のメール (アクセストークンの場合は空欄) | Atlassian のメール(アクセストークンの場合は空欄) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Config (JSON) | 設定 (JSON) | 設定(JSON) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Connect an agent (step 1 and 2 of 3) | エージェントを接続 (3 ステップ中の 1・2) | エージェントを接続(3 ステップ中の 1・2) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Context window (tokens) | コンテキストウィンドウ (トークン) | コンテキストウインドウ(トークン) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles); Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Copies each Bot's Library (files, canvases and crew files) into a "Tabs Backup" folder in … | 各 Bot のライブラリ (ファイル、キャンバス、Crew のファイル) を… | 各 Bot のライブラリ(ファイル、キャンバス、Crew のファイル) を… | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Custom (set earlier) | カスタム (以前の設定) | カスタム(以前の設定) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Custom (the switches below) | カスタム (下のスイッチ) | カスタム(下のスイッチ) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Daily limit, all Bots | 1 日の上限 (全 Bot) | 1 日の上限(全 Bot) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Daily limit, each Bot | 1 日の上限 (Bot ごと) | 1 日の上限(Bot ごと) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Default (Inter) | デフォルト (Inter) | デフォルト(Inter) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Deletes the package, its skills and its MCP servers (with any saved token), and turns it o… | パッケージ、そのスキル、MCP サーバ (保存済みのトークンを含む) を削除し、すべての Bot でオフにします。 | パッケージ、そのスキル、MCP サーバ(保存済みのトークンを含む) を削除し、すべての Bot でオフにします。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Detect from the remote (default) | リモートから検出 (デフォルト) | リモートから検出(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Downloading the search model once ({v0}{v1} MB{v2}). Search uses keywords until it finishe… | 検索モデルを一度だけダウンロードしています ({v0}{v1} MB{v2})。完了するまで、検索はキーワードで行われます。 | 検索モデルを一度だけダウンロードしています({v0}{v1} MB{v2})。完了するまで、検索はキーワードで行われます。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Encrypted, versioned copies of your Tabs data (chats, memory, vault, files). Off by defaul… | Tabs のデータ (チャット、メモリ、保管庫、ファイル) の暗号化されたバージョン管理コピーです。デフォルトではオフです。 | Tabs のデータ(チャット、メモリ、保管庫、ファイル) の暗号化されたバージョン管理コピーです。デフォルトではオフです。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Every 30 seconds (default) | 30 秒ごと (デフォルト) | 30 秒ごと(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Every 5 minutes (default) | 5 分ごと (デフォルト) | 5 分ごと(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Every minute (default) | 1 分ごと (デフォルト) | 1 分ごと(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Files go to your Downloads folder, with (1), (2) added to a name already taken. | ファイルはダウンロードフォルダに保存されます。同じ名前がある場合は (1)、(2) が付きます。 | ファイルはダウンロードフォルダに保存されます。同じ名前がある場合は(1)、(2) が付きます。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Itself (no alias) | 自分自身 (エイリアスなし) | 自分自身(エイリアスなし) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| J and K move, 1 to 9 pick an answer and Enter sends it, R answers with a reason (on a fail… | J と K で移動、1～9 で回答を選択、Enter で送信、R で理由を付けて回答 (失敗または一時停止中の実行は再開)、L でリンク先のページを開く、O で実行を開く、/ でフィルタします。 | J と K で移動、1～9 で回答を選択、Enter で送信、R で理由を付けて回答(失敗または一時停止中の実行は再開)、L でリンク先のページを開く、O で実行を開く、/ でフィルタします。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Keep a work and a personal login for the same coding engine. Pick the account when you sta… | …始時にアカウントを選ぶか、Bot に伝えてください (「仕事用の Claude を使って」など)。Ta… | …始時にアカウントを選ぶか、Bot に伝えてください(「仕事用の Claude を使って」など)。Ta… | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Keep my files as they are (nothing is recorded for this session's files) | ファイルはそのままにする (このセッションのファイルには何も記録されません) | ファイルはそのままにする(このセッションのファイルには何も記録されません) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Keep my files as they are (only the conversation goes back) | ファイルはそのままにする (会話だけが元に戻ります) | ファイルはそのままにする(会話だけが元に戻ります) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Keybindings file (JSON) | キーバインドファイル (JSON) | キーバインドファイル(JSON) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Launch arguments (optional) | 起動引数 (任意) | 起動引数(任意) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Launch arguments, one per line (up to {LAUNCH_ARGS_MAX}) | 起動引数 (1 行に 1 つ、最大 {LAUNCH_ARGS_MAX} 個) | 起動引数(1 行に 1 つ、最大 {LAUNCH_ARGS_MAX} 個) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Legacy ({length}) | レガシー ({length}) | レガシー({length}) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Let agents propose MCP servers (unverified) | エージェントに MCP サーバを提案させる (未検証) | エージェントに MCP サーバを提案させる(未検証) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Lets a routine be started by a web link (webhook). | Web リンク (Webhook) でルーティンを開始できるようにします。 | Web リンク(Webhook) でルーティンを開始できるようにします。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Linear: a personal API key. Jira Cloud: the site (yourteam.atlassian.net), your email and … | Linear: 個人用 API キー。Jira Cloud: サイト (yourteam.atlassian.net)、メールアドレス、API トークン。 | Linear: 個人用 API キー。Jira Cloud: サイト(yourteam.atlassian.net)、メールアドレス、API トークン。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Link to a package (.zip, https only) | パッケージへのリンク (.zip、https のみ) | パッケージへのリンク(.zip、https のみ) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Live call transcription (unverified) | 通話のライブ文字起こし (未検証) | 通話のライブ文字起こし(未検証) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Load balancing (unverified) | 負荷分散 (未検証) | 負荷分散(未検証) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Load the file as it is now (drops your edit) | ファイルを現在の状態で読み込む (編集内容は破棄されます) | ファイルを現在の状態で読み込む(編集内容は破棄されます) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Local (whisper.cpp){v0} | ローカル (whisper.cpp){v0} | ローカル(whisper.cpp){v0} | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Logs (days) | ログ (日数) | ログ(日数) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| MCP gateway (unverified) | MCP ゲートウェイ (未検証) | MCP ゲートウェイ(未検証) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Makes secondary text and borders stronger (above 100) or softer (below 100). Works with Li… | 補助テキストと境界線を強く (100 超) または弱く (100 未満) します。Liquid Glass のオン/オフにかかわらず機能します。 | 補助テキストと境界線を強く(100 超) または弱く(100 未満) します。Liquid Glass のオン/オフにかかわらず機能します。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Memory in megabytes | メモリ (MB) | メモリ(MB) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Merge bursts into one run (seconds, 0 or 10-3600) | 連続した操作を 1 回の実行にまとめる (秒、0 または 10～3600) | 連続した操作を 1 回の実行にまとめる(秒、0 または 10～3600) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Merge per (path, empty = all) | パスごとにマージ (空 = すべて) | パスごとにマージ(空 = すべて) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| More (an update is available) | その他 (アップデートあり) | その他(アップデートあり) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Name (optional) | 名前 (省略可能) | 名前(省略可能) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Name, e.g. Work | 名前 (例: 仕事) | 名前(例: 仕事) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Naming instructions, for example: include the ticket number | 命名の指示 (例: チケット番号を含める) | 命名の指示(例: チケット番号を含める) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| New tab ({v0}T) | 新規タブ ({v0}T) | 新規タブ({v0}T) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Not now: deny this request (Esc) | 今はしない: このリクエストを拒否 (Esc) | 今はしない: このリクエストを拒否(Esc) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Not trusted (default) | 信頼しない (デフォルト) | 信頼しない(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Note for the Bot (optional) | Bot へのメモ (任意) | Bot へのメモ(任意) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Now: {v0} tokens ({v1}), {v2} images, {v3}. | 現在: {v0} トークン ({v1})、画像 {v2} 枚、{v3}。 | 現在: {v0} トークン({v1})、画像 {v2} 枚、{v3}。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Off by default. On: sessions and old Bot threads carrying one of the tags below leave ever… | …トと検索から除外されます。タグはスレッドのメニュー (タグ…) で設定します。 | …トと検索から除外されます。タグはスレッドのメニュー(タグ…) で設定します。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Off: coding sessions use only the project's own Claude Code setup (project MCP servers are… | …自体の Claude Code 設定のみを使います (プロジェクトの MCP サーバも読み込まれません… | …自体の Claude Code 設定のみを使います(プロジェクトの MCP サーバも読み込まれません… | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Off: every session asks on approval cards (default) | オフ: すべてのセッションが承認カードで確認します (デフォルト) | オフ: すべてのセッションが承認カードで確認します(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| On another computer, paste the address the browser ended on (or the code it shows), then F… | 別のコンピュータで、ブラウザが最終的に開いたアドレス (または表示されたコード) を貼り付けて、サインインを完了してください。 | 別のコンピュータで、ブラウザが最終的に開いたアドレス(または表示されたコード) を貼り付けて、サインインを完了してください。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Once Bots together spend this much in a day, they stop (or you get a warning, below). | Bot 全体の 1 日の支出がこの額に達すると、停止します (または下で警告が出ます)。 | Bot 全体の 1 日の支出がこの額に達すると、停止します(または下で警告が出ます)。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| One Claude Code rule per line, like Bash(rm -rf *). Every session refuses these on top of … | 1 行に Claude Code のルールを 1 つ (例: Bash(rm -rf *))。すべてのセッションが、Tabs 自身のリストに加えてこれらを拒否します。最大 {DENY_RULES_MAX} 件。 | 1 行に Claude Code のルールを 1 つ(例: Bash(rm -rf *))。すべてのセッションが、Tabs 自身のリストに加えてこれらを拒否します。最大 {DENY_RULES_MAX} 件。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| One per line, like Bash(rm -rf *) | 1 行に 1 つ (例: Bash(rm -rf *)) | 1 行に 1 つ(例: Bash(rm -rf *)) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Only edited tracked files (new untracked files are deleted) | 編集した追跡対象ファイルのみ (新しい未追跡ファイルは削除されます) | 編集した追跡対象ファイルのみ(新しい未追跡ファイルは削除されます) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Open (default app) | 開く (デフォルトのアプリ) | 開く(デフォルトのアプリ) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Open at once (1-10) | 一度に開く数 (1~10) | 一度に開く数(1~10) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Original attachments (not included) | 元の添付ファイル (含まれません) | 元の添付ファイル(含まれません) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Pick or type a tool or command, like git or Edit | ツールまたはコマンドを選ぶか入力します (git や Edit など) | ツールまたはコマンドを選ぶか入力します(git や Edit など) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Pick this only for a self-hosted server the remote's name does not give away. Pull request… | …インイン済みのそのホスト専用のコマンドラインツール (gh、glab、az、tea) で開きます。Bi… | …インイン済みのそのホスト専用のコマンドラインツール(gh、glab、az、tea) で開きます。Bi… | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Popup blocked ({count}) — Allow | ポップアップをブロックしました ({count}) — 許可 | ポップアップをブロックしました({count}) — 許可 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Popup blocked ({count}): allow | ポップアップをブロックしました ({count}): 許可 | ポップアップをブロックしました({count}): 許可 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Prefix and the task title (default) | プレフィックスとタスクのタイトル (デフォルト) | プレフィックスとタスクのタイトル(デフォルト) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Press the new keys (Esc unbinds) | 新しいキーを押してください (Esc で割り当て解除) | 新しいキーを押してください(Esc で割り当て解除) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Press the new shortcut (Esc resets) | 新しいショートカットを押してください (Esc でリセット) | 新しいショートカットを押してください(Esc でリセット) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Price in (USD per 1M tokens) | 入力価格 (100万トークンあたり USD) | 入力価格(100万トークンあたり USD) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Price out (USD per 1M tokens) | 出力価格 (100万トークンあたり USD) | 出力価格(100万トークンあたり USD) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Proceed to {host} (unsafe) | {host} に進む (安全ではありません) | {host} に進む(安全ではありません) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Put cloned projects in host/owner/repo folders under the projects folder, like github.com/… | クローンしたプロジェクトを、1つのフォルダにまとめず、プロジェクトフォルダ内の host/owner/repo フォルダ (github.com/owner/repo など) に置きます。デフォルトではオフです。 | クローンしたプロジェクトを、1 つのフォルダにまとめず、プロジェクトフォルダ内の host/owner/repo フォルダ(github.com/owner/repo など) に置きます。デフォルトではオフです。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles); Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Queue for after this turn (Alt+Enter) | このターンの後にキューに追加 (Alt+Enter) | このターンの後にキューに追加(Alt+Enter) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Reload (discard my edits) | 再読み込み (編集内容を破棄) | 再読み込み(編集内容を破棄) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Removed (created by the later turns) | 削除済み (後のターンで作成) | 削除済み(後のターンで作成) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Removed (created during the turn) | 削除済み (ターン中に作成) | 削除済み(ターン中に作成) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Removing {email} revokes Tabs's access (the token) and deletes its drafts, held and queued… | {email} を削除すると、Tabs のアクセス (トークン) が取り消され、下書き、保留中とキュー内のメール、Gmail の監視位置が削除されます。続けるには「削除を確定」を押してください。 | {email} を削除すると、Tabs のアクセス(トークン) が取り消され、下書き、保留中とキュー内のメール、Gmail の監視位置が削除されます。続けるには「削除を確定」を押してください。 | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| Repositories are found inside the project folder (one level down, plus one inside folders … | リポジトリはプロジェクトフォルダ内で検出されます (1階層下と、src や packages などのフォルダ内の1階層)。ほかの場所にあるリポジトリはフォルダを追加するか、.code-workspace ファイルに記載されたフォルダを読み込んでください。コンピュータごとに最大128件です。除外するには、.tabs/project.… | リポジトリはプロジェクトフォルダ内で検出されます(1 階層下と、src や packages などのフォルダ内の 1 階層)。ほかの場所にあるリポジトリはフォルダを追加するか、.code-workspace ファイルに記載されたフォルダを読み込んでください。コンピュータごとに最大 128 件です。除外するには、.tabs/project.… | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles); Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Resize the page (arrow keys nudge, Shift for bigger steps) | ページのサイズを変更 (矢印キーで微調整、Shift で大きく変更) | ページのサイズを変更(矢印キーで微調整、Shift で大きく変更) | Punctuation: no space between Japanese text and an opening parenthesis (chunks mixed both styles) |
| A page a Bot opens floats over the chat as a small player you can drag and resize, and hid… | Bot が開いたページは、ドラッグやサイズ変更ができる小さなプレーヤーとしてチャットの上に浮かび、ステージを隠すと最前面のブラウザタブが浮かびます。オフの場合、ページはステージに残ります。 | Bot が開いたページは、ドラッグやサイズ変更ができる小さなプレーヤとしてチャットの上に浮かび、ステージを隠すと最前面のブラウザタブが浮かびます。オフの場合、ページはステージに残ります。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Add an MCP server | MCP サーバーを追加 | MCP サーバを追加 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Add filter | フィルターを追加 | フィルタを追加 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Add folder | フォルダーを追加 | フォルダを追加 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Add reviewer | レビュアーを追加 | レビュアを追加 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Add server | サーバーを追加 | サーバを追加 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| All servers | すべてのサーバー | すべてのサーバ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Applies to the Commit and Push buttons in a coding session's tab. A hook a worker wrote ru… | コーディングセッションのタブにある「コミット」と「プッシュ」ボタンに適用されます。ワーカーが書いたフックはあなたとして実行されるため、必要な場合以外はオフのままにしてください。 | コーディングセッションのタブにある「コミット」と「プッシュ」ボタンに適用されます。ワーカが書いたフックはあなたとして実行されるため、必要な場合以外はオフのままにしてください。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Background workers | バックグラウンドワーカー | バックグラウンドワーカ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Collapse all folders | すべてのフォルダーを折りたたむ | すべてのフォルダを折りたたむ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Context window | コンテキストウィンドウ | コンテキストウインドウ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Correct the context window, image support, reasoning and price Tabs assumes for a model. | モデルについて Tabs が想定しているコンテキストウィンドウ、画像対応、推論、価格を修正します。 | モデルについて Tabs が想定しているコンテキストウインドウ、画像対応、推論、価格を修正します。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Current folder | 現在のフォルダー | 現在のフォルダ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Files and folders | ファイルとフォルダー | ファイルとフォルダ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Folder | フォルダー | フォルダ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Folder path | フォルダーのパス | フォルダのパス | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Folder… | フォルダー… | フォルダ… | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Found in your agents | エージェントで見つかったサーバー | エージェントで見つかったサーバ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Header | ヘッダー | ヘッダ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Headers | ヘッダー | ヘッダ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Labs holds switches for power users and features still being tried. They can change or go … | 試験的機能には、上級ユーザー向けのスイッチや試用中の機能があります。変更や廃止の可能性があり、Bot の権限を広げるものもあります。 | 試験的機能には、上級ユーザ向けのスイッチや試用中の機能があります。変更や廃止の可能性があり、Bot の権限を広げるものもあります。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| MCP servers | MCP サーバー | MCP サーバ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| New private window | 新しいプライベートウィンドウ | 新しいプライベートウインドウ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| New window | 新しいウィンドウ | 新しいウインドウ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| No MCP servers found for this folder. | このフォルダーには MCP サーバが見つかりません。 | このフォルダには MCP サーバが見つかりません。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Open in browser | ブラウザーで開く | ブラウザで開く | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Open in editor | エディターで開く | エディタで開く | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Open in system browser | システムのブラウザーで開く | システムのブラウザで開く | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Open logs folder | ログフォルダーを開く | ログフォルダを開く | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Return to main window | メインウィンドウに戻る | メインウインドウに戻る | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Screen reader window title | スクリーンリーダー用のウィンドウタイトル | スクリーンリーダー用のウインドウタイトル | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Secret providers | シークレットプロバイダー | シークレットプロバイダ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Server | サーバー | サーバ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Servers | サーバー | サーバ | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Show window | ウィンドウを表示 | ウインドウを表示 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Tell a development or nightly build from the release: a version pill, the window artwork, … | 開発版や Nightly 版をリリース版と区別する表示: バージョンのピル、ウィンドウのアートワーク、または表示なし。 | 開発版や Nightly 版をリリース版と区別する表示: バージョンのピル、ウインドウのアートワーク、または表示なし。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| The conversation after turn {turn} is dropped too, so the worker continues from there on y… | ターン {turn} 以降の会話も削除されるため、ワーカーは次のメッセージからそこを起点に続行します。 | ターン {turn} 以降の会話も削除されるため、ワーカは次のメッセージからそこを起点に続行します。 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| The owner's account from Source control, else the active gh login | ソース管理のオーナーのアカウント。なければ有効な gh ログイン | ソース管理のオーナのアカウント。なければ有効な gh ログイン | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Username | ユーザー名 | ユーザ名 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Worker's summary | ワーカーの要約 | ワーカの要約 | Glossary spelling: Apple style without the trailing long-vowel mark (サーバ, フォルダ, フィルタ, ブラウザ, エディタ, プロバイダ, ユーザ...) and ウインドウ; chunks mixed both |
| Call this number? | この番号に電話しますか？ | この番号に電話しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Change a routine? | ルーティンを変更しますか？ | ルーティンを変更しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Change {title} to {state}? | {title} を{state}に変更しますか？ | {title} を{state}に変更しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Clear browsing history? | 閲覧履歴を消去しますか？ | 閲覧履歴を消去しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Close this terminal? | このターミナルを閉じますか？ | このターミナルを閉じますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Continue a Claude Code session? | Claude Code のセッションを続けますか？ | Claude Code のセッションを続けますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Create a routine? | ルーティンを作成しますか？ | ルーティンを作成しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Create or change a routine? | ルーティンを作成または変更しますか？ | ルーティンを作成または変更しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Delete a routine? | ルーティンを削除しますか？ | ルーティンを削除しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Delete everything in Trash forever? | ゴミ箱の中身をすべて完全に削除しますか？ | ゴミ箱の中身をすべて完全に削除しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Delete this UI? | この UI を削除しますか？ | この UI を削除しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Discard your changes? | 変更を破棄しますか？ | 変更を破棄しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Edit a file on your computer? | コンピュータ上のファイルを編集しますか？ | コンピュータ上のファイルを編集しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Edit a file on {bot}'s computer? | {bot} のコンピュータ上のファイルを編集しますか？ | {bot} のコンピュータ上のファイルを編集しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| Edit from here? | ここから編集しますか？ | ここから編集しますか? | Punctuation: full-width question mark normalized to ? as used in the other chunks |
| No web link was given | ウェブリンクが指定されていません | Web リンクが指定されていません | Consistency: Web (catalog uses "Web アドレス", "Web 検索"), not ウェブ |
| Search the web for “{text}” | “{text}” をウェブで検索 | “{text}” をWeb で検索 | Consistency: Web (catalog uses "Web アドレス", "Web 検索"), not ウェブ |
| Monitor | モニター | モニタ | Glossary spelling: no trailing long-vowel mark (シミュレータ, モニタ, オーケストレータ) |
| Orchestrator | オーケストレーター | オーケストレータ | Glossary spelling: no trailing long-vowel mark (シミュレータ, モニタ, オーケストレータ) |
| Resource monitor | リソースモニター | リソースモニタ | Glossary spelling: no trailing long-vowel mark (シミュレータ, モニタ, オーケストレータ) |
| Retry monitor | モニターを再試行 | モニタを再試行 | Glossary spelling: no trailing long-vowel mark (シミュレータ, モニタ, オーケストレータ) |
| Simulator | シミュレーター | シミュレータ | Glossary spelling: no trailing long-vowel mark (シミュレータ, モニタ, オーケストレータ) |
| Simulator screen | シミュレーターの画面 | シミュレータの画面 | Glossary spelling: no trailing long-vowel mark (シミュレータ, モニタ, オーケストレータ) |
| Tabs app on the other computer | もう一方のコンピュータの Tabs App | もう一方のコンピュータの Tabs アプリ | Consistency: App -> アプリ |
| Tabs only (no plugins, apps or MCP servers) | Tabs のみ(プラグイン、App、MCP サーバなし) | Tabs のみ(プラグイン、アプリ、MCP サーバなし) | Consistency: App -> アプリ |
| Copy as HTML | HTMLとしてコピー | HTML としてコピー | Spacing like the other "Copy as" entries |
| Pairing QR code | ペアリング用QRコード | ペアリング用 QR コード | Spacing like 参加用 QR コード |
| Back a sentence | 1文戻る | 1 文戻る | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Extra model ids for the coding model menu, one per line, as the id or id \| display name. | コーディングモデルメニューに追加するモデル ID。1行に1つ、ID または「ID \| 表示名」の形式で入力します。 | コーディングモデルメニューに追加するモデル ID。1 行に 1 つ、ID または「ID \| 表示名」の形式で入力します。 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Folders you used with Claude Code or Codex. Active in the last 30 days with three or more … | Claude Code または Codex で使ったフォルダ。過去30日間に有効で、会話が3件以上あるものにチェックが付いています。 | Claude Code または Codex で使ったフォルダ。過去 30 日間に有効で、会話が 3 件以上あるものにチェックが付いています。 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Forward a sentence | 1文進む | 1 文進む | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| From .tabs/project.json. With an approved create command, a new task builds its workspace … | …りにそのコマンドでワークスペースを構築します(10分の制限、一度に1つ)。削除コマンドはワークスペースをクリーンアップ… | …りにそのコマンドでワークスペースを構築します(10 分の制限、一度に 1 つ)。削除コマンドはワークスペースをクリーンアップ… | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Hide for an hour | 1時間隠す | 1 時間隠す | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Hold or press twice | 長押しまたは2回押す | 長押しまたは 2 回押す | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Hold ⌘Q or press it twice (default), or press it twice only. Turn the switch above off to … | ⌘Q を長押しするか2回押します(デフォルト)。または2回押すだけにもできます。1回押しで終了するには、上のスイッチをオフにしてください。 | ⌘Q を長押しするか 2 回押します(デフォルト)。または 2 回押すだけにもできます。1 回押しで終了するには、上のスイッチをオフにしてください。 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Ignore repeats (path of a delivery id, kept 7 days) | 繰り返しを無視(配信 ID のパス、7日間保持) | 繰り返しを無視(配信 ID のパス、7 日間保持) | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Install and sign in to Claude Code and Codex, one numbered step at a time, or set them all… | Claude Code と Codex のインストールとサインインを、番号付きの手順で1つずつ、またはまとめて設定します。実際のアカウントがない状態では未検証です。 | Claude Code と Codex のインストールとサインインを、番号付きの手順で 1 つずつ、またはまとめて設定します。実際のアカウントがない状態では未検証です。 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Installs a new release a day after it ships, only while no Bot or coding session is workin… | 新しいリリースを公開の1日後にインストールします。Bot やコーディングセッションが作業していないときに限ります。失敗した場合は1日後に再試行します。 | 新しいリリースを公開の 1 日後にインストールします。Bot やコーディングセッションが作業していないときに限ります。失敗した場合は 1 日後に再試行します。 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Invites a Bot to reply here once | Bot を1度だけここでの返信に招待します | Bot を 1 度だけここでの返信に招待します | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| It stays in Trash for 30 days. | ゴミ箱に30日間残ります。 | ゴミ箱に 30 日間残ります。 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Passphrase (8+ characters) | パスフレーズ(8文字以上) | パスフレーズ(8 文字以上) | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Per feature, USD per day (0 = off) | 機能ごと、1日あたり USD (0 = オフ) | 機能ごと、1 日あたり USD (0 = オフ) | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Per provider, USD per day (0 = off) | プロバイダごと、1日あたり USD (0 = オフ) | プロバイダごと、1 日あたり USD (0 = オフ) | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Pick one item | 項目を1つ選択 | 項目を 1 つ選択 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Pick one of your repositories | リポジトリを1つ選択 | リポジトリを 1 つ選択 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Pick one… | 1つ選択… | 1 つ選択… | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Press twice | 2回押す | 2 回押す | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Refresh every 10 seconds | 10秒ごとに更新 | 10 秒ごとに更新 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not) |
| Repeated steps are folded into one line. | 繰り返されたステップは1行にまとめられます。 | 繰り返されたステップは 1 行にまとめられます。 | Spacing: a space between a number and Japanese text, like the 145 entries that already had it (36 did not); Spacing: Japanese text, space, number, space, unit (e.g. 手順で 1 つずつ), matching the rest of the catalog |
| Sessions use the Claude account you are logged in to in the Claude CLI. No key is passed. | セッションは、Claude CLI でログインしているClaude アカウントを使います。キーは渡されません。 | セッションは、Claude CLI でログインしている Claude アカウントを使います。キーは渡されません。 | Spacing between Japanese and Latin words |
| {voiceLabel} sends no word timings, so there is no highlight. Pick a voice from "On this M… | {voiceLabel} は単語ごとのタイミングを送らないため、ハイライトは表示されません。追って読むには、「このMac上」の音声を選んでください。 | {voiceLabel} は単語ごとのタイミングを送らないため、ハイライトは表示されません。追って読むには、「この Mac 上」の音声を選んでください。 | Spacing between Japanese and Latin words |
| Shell commands, pushes, web and edits outside the worktree or to sensitive files (.git*, .… | シェルコマンド、プッシュ、ウェブ、ワークツリー外または機密ファイル(.git*、.claude、.env*、package.json、ロックファイル、scripts/、Makefile)への編集は、引き続き確認されます。 | シェルコマンド、プッシュ、Web、ワークツリー外または機密ファイル(.git*、.claude、.env*、package.json、ロックファイル、scripts/、Makefile)への編集は、引き続き確認されます。 | Consistency: Web, not ウェブ |
|  from {marketplace} | {marketplace} から |  {marketplace} から | Fragment appended to a name: keep the leading space the English key has |
| from  | 送信元: | 送信元:  | Fragment followed by a value: keep the trailing space the English key has |
| refused:  | 拒否: | 拒否:  | Fragment followed by a reason: keep the trailing space the English key has |
