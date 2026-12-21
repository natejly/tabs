# zh-Hans review

Reviewer pass over all 11 chunks (4,950 keys): every key with a context field (3,102) read in full, plus 462 of the 1,848 context-free entries (every 4th, spread over all chunks). Consistency was checked by counting each glossary term across all chunks. 229 entries changed; all 11 chunks pass tools/check.mjs.

## Decisions

- Quotes: 「」 everywhere (was 133 curly vs 29 corner).
- Glossary alignment: issue=问题 (was 议题/issue), token stays token (was 令牌), account=账户 (was 账号), artifact=产物 (was 工件/构件), screenshot=截屏, thread=讨论串, Pin/Unpin=固定/取消固定, Copy=拷贝 so Copied=已拷贝.
- Coding = 编码 (66 vs 14 编程), passphrase = 密码短语 (was 口令 in four places), sheet = 工作表 in spreadsheet UI, Watch = 监视 (separate from Follow = 关注), on/off verbs 开启/关闭.
- Kept on purpose: 重新命名 and 存储 (glossary, macOS wording), 已归档 for both Archived and Settled (glossary), 会话 / 对话 / 聊天 split (session / conversation / chat), 内存 for system memory vs 记忆 for Bot memory.

## Changes (English key, before, after, why)

| Key | Before | After | Why |
|---|---|---|---|
| A Bot would like to run coding sessions on this computer. It cannot link it itself.{v0} | 有 Bot 想在这台电脑上运行编程会话，但它无法自行关联。{v0} | 有 Bot 想在这台电脑上运行编码会话，但它无法自行关联。{v0} | coding = 编码 (66 vs 14) |
| A coding agent may propose adding, replacing or removing an MCP server. Every change asks … | 编程智能体可能会提议添加、替换或移除 MCP 服务器。每项更改都会先通过卡片询问你；密钥只会通过密钥卡片传递。 | 编码智能体可能会提议添加、替换或移除 MCP 服务器。每项更改都会先通过卡片询问你；密钥只会通过密钥卡片传递。 | coding = 编码 (66 vs 14) |
| A coding session | 一个编程会话 | 一个编码会话 | coding = 编码 (66 vs 14) |
| A single ⌘Q only shows a hint. Hold it or press it twice to quit. The Quit menu item and t… | 单按一次 ⌘Q 只会显示提示。按住或连按两次才会退出。「退出」菜单项和托盘仍会立即退出。 | 单按一次 ⌘Q 只会显示提示。按住或连按两次才会退出。「退出」菜单项和托盘仍会立即退出。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Add account | 添加账号 | 添加账户 | glossary: account = 账户 |
| Add sheet | 添加表格 | 添加工作表 | sheet = 工作表 everywhere in spreadsheet UI |
| Add to coding session | 添加到编程会话 | 添加到编码会话 | coding = 编码 (66 vs 14) |
| Added to the coding session’s message | 已添加到编程会话的消息中 | 已添加到编码会话的消息中 | coding = 编码 (66 vs 14) |
| Allow bypass-permissions coding sessions | 允许绕过权限的编程会话 | 允许绕过权限的编码会话 | coding = 编码 (66 vs 14) |
| Ambition | 雄心 | 进取心 | 「雄心」 reads as a personality trait; this is a level of initiative |
| Applies to the Commit and Push buttons in a coding session's tab. A hook a worker wrote ru… | 适用于编程会话标签页中的「提交」和「推送」按钮。Bot 编写的钩子会以你的身份运行，除非你依赖它，否则请保持关闭。 | 适用于编码会话标签页中的「提交」和「推送」按钮。Bot 编写的钩子会以你的身份运行，除非你依赖它，否则请保持关闭。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same; coding = 编码 (66 vs 14) |
| Arrange the details on each coding-session row: pick the line, and move an item up or down… | 安排每个编程会话行上的详细信息：选择所在行，并在该行内上移或下移项目。标题始终显示。 | 安排每个编码会话行上的详细信息：选择所在行，并在该行内上移或下移项目。标题始终显示。 | coding = 编码 (66 vs 14) |
| Artifacts | 构件 | 产物 | glossary: artifact = 产物 |
| Ask before a coding session is archived or settled. Off does it at once; Undo still brings… | 归档或结束编程会话前先询问。关闭则立即执行；仍可撤销找回。 | 归档（或自动归档）编码会话前先询问。关闭则立即执行；仍可用撤销找回。 | 结束 is not the Settled state (glossary: 已归档) |
| Ask before a pinned Bot, site or coding session is unpinned. Off unpins at once. | 取消固定已固定的 Bot、网站或编程会话前先询问。关闭则立即取消固定。 | 取消固定已固定的 Bot、网站或编码会话前先询问。关闭则立即取消固定。 | coding = 编码 (66 vs 14) |
| Assignee | 受理人 | 负责人 | 受理人 is a ticketing term; 负责人 is the natural issue/PR word |
| Assignees | 受理人 | 负责人 | same |
| Attach files… | 附加文件… | 添加附件… | match 「Attach files」 |
| Audio goes to the transcription engine chosen in Settings (local whisper.cpp by default, O… | 音频会发送到「设置」中选定的转写引擎（默认是本地 whisper.cpp，也可选 OpenAI），文字记录存放在服务器主机上。 | 音频会发送到「设置」中选定的转写引擎（默认是本地 whisper.cpp，也可选 OpenAI），文字记录存放在服务器主机上。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Auto uses the GPU and switches to the CPU for good once the GPU fails. | 「自动」会使用 GPU，GPU 一旦失败就永久切换到 CPU。 | 「自动」会使用 GPU，GPU 一旦失败就永久切换到 CPU。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Auto-pull, commit wording and the merge method are also set below under Worktrees and Pull… | 自动拉取、提交措辞和合并方式也可在下方的「工作树」和「拉取请求」中设置。选择一个项目，可为它切换引擎、MCP 服务器和技能。 | 自动拉取、提交措辞和合并方式也可在下方的「工作树」和「拉取请求」中设置。选择一个项目，可为它切换引擎、MCP 服务器和技能。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Back to Labs | 返回实验室 | 返回实验功能 | Labs = 实验功能 elsewhere |
| Back to issues | 返回议题 | 返回问题 | glossary: issue = 问题 |
| Battery saver pauses background indexing, fetches, pull request checks and engine checks w… | Mac 使用电池时，省电模式会暂停后台索引、抓取、拉取请求检查和引擎检查，且检查频率降低为三分之一。「性能」模式的检查频率加倍，并且不会因电池而暂停。 | Mac 使用电池时，省电模式会暂停后台索引、抓取、拉取请求检查和引擎检查，且检查频率降低为三分之一。「性能」模式的检查频率加倍，并且不会因电池而暂停。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Bearer token | Bearer 令牌 | Bearer token | glossary: token stays token |
| Bearer token (optional) | Bearer 令牌（可选） | Bearer token（可选） | glossary: token stays token |
| Bypass-permissions is Claude Code's --dangerously-skip-permissions: that session runs comm… | 「绕过权限」即 Claude Code 的 --dangerously-skip-permissions：该会话无需批准卡片即可运行命令和编辑文件（Tabs 的拒绝列表仍然生效）。只有你能开启它；仅在它开启时 Bot 才能请求此模式，且读取过网页、电子邮件或其他外部内容的回合不能请求。处于此模式的会话会显示红色「绕过」 | 「绕过权限」即 Claude Code 的 --dangerously-skip-permissions：该会话无需批准卡片即可运行命令和编辑文件（Tabs 的拒绝列表仍然生效）。只有你能开启它；仅在它开启时 Bot 才能请求此模式，且读取过网页、电子邮件或其他外部内容的回合不能请求。处于此模式的会话会显示红色「绕过」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Captures (days) | 捕获保留天数 | 截取内容保留天数 | matches 截取 |
| Changes here override the all-projects value for this project only. Leave a row on Inherit… | 这里的更改只会覆盖此项目的「所有项目」值。某一行保持「继承」即跟随该值。 | 这里的更改只会覆盖此项目的「所有项目」值。某一行保持「继承」即跟随该值。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Checked the first time a text is sent, or when you press Check again. | 首次发送文本时，或按「重新检查」时会检查。 | 首次发送文本时，或按「重新检查」时会检查。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Choose Tabs in the macOS prompt, or in System Settings > Desktop & Dock | 在 macOS 提示中选择 Tabs，或前往「系统设置 > 桌面与程序坞」 | 在 macOS 提示中选择 Tabs，或前往「系统设置 > 桌面与程序坞」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Choose where the Simulator panel and a Bot's device tools run devices: another Mac over SS… | 选择「模拟器」面板和 Bot 的设备工具在哪里运行设备：通过 SSH 连接的另一台 Mac、云端模拟器服务或设备池。需要开启「使用设备」。关闭时只用这台 Mac 上的模拟器。尚未在真实主机或账户上试过。 | 选择「模拟器」面板和 Bot 的设备工具在哪里运行设备：通过 SSH 连接的另一台 Mac、云端模拟器服务或设备池。需要开启「使用设备」。关闭时只用这台 Mac 上的模拟器。尚未在真实主机或账户上试过。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Click a key, then press the new one. Esc or Unassign leaves it unbound. Menu bar items sho… | 点按某个按键，再按新的按键。按 Esc 或「取消分配」则不绑定。菜单栏项目也会显示新按键。 | 点按某个按键，再按新的按键。按 Esc 或「取消分配」则不绑定。菜单栏项目也会显示新按键。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Click the link there, or paste it in Settings > Serving > Pair a new server. | 请在那里点击链接，或把它粘贴到「设置 > 服务 > 配对新服务器」中。 | 请在那里点击链接，或把它粘贴到「设置 > 服务 > 配对新服务器」中。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Coding sessions reach your URL servers through a loopback address on this Mac, so a server… | 编码会话通过这台 Mac 上的环回地址访问你的 URL 服务器，因此服务器 token 不会出现在智能体配置中。需要开启「与编码会话共享 MCP 服务器」（设置 > 工具）。 | 编码会话通过这台 Mac 上的环回地址访问你的 URL 服务器，因此服务器 token 不会出现在智能体配置中。需要开启「与编码会话共享 MCP 服务器」（设置 > 工具）。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Comma separated, up to 16 tags of 64 characters; case is ignored. Used only while Hide tag… | 以逗号分隔，最多 16 个标签，每个最多 64 个字符；不区分大小写。仅在「隐藏带标签的讨论串」开启时使用。 | 以逗号分隔，最多 16 个标签，每个最多 64 个字符；不区分大小写。仅在「隐藏带标签的讨论串」开启时使用。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Comment (optional) | 添加评论（可选） | 评论（可选） | 「添加评论」 changed the meaning of a field label |
| Continuing the most recent conversation: this runs in the current checkout. | 继续最近的对话：将在当前工作副本中运行。 | 继续最近的对话：将在当前检出中运行。 | same |
| Copied | 已复制 | 已拷贝 | Copy = 拷贝, so Copied = 已拷贝 |
| Copied {what} | 已复制{what} | 已拷贝{what} | Copy = 拷贝, so Copied = 已拷贝 |
| Copies each Bot's Library (files, canvases and crew files) into a "Tabs Backup" folder in … | 将每个 Bot 的资料库（文件、画布和 Crew 文件）拷贝到你 Google Drive 中名为「Tabs Backup」的文件夹，这样即使电脑丢失也能保留。只上传有变化的内容。默认关闭。 | 将每个 Bot 的资料库（文件、画布和 Crew 文件）拷贝到你 Google Drive 中名为「Tabs Backup」的文件夹，这样即使电脑丢失也能保留。只上传有变化的内容。默认关闭。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Copy checkout command | 拷贝检出工作副本的命令 | 拷贝检出命令 | same |
| Copy source | 拷贝源码 | 拷贝源代码 | same |
| Could not load artifacts: {err} | 无法加载工件：{err} | 无法加载产物：{err} | glossary: artifact = 产物 |
| Could not open the Downloads folder | 无法打开「下载」文件夹 | 无法打开「下载」文件夹 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Could not save | 无法保存 | 无法存储 | Save = 存储 |
| Current checkout | 当前工作副本 | 当前检出 | glossary: checkout = 检出 |
| Delete sheet | 删除表格 | 删除工作表 | same |
| Device pools (Labs) | 设备池（实验室） | 设备池（实验功能） | same |
| Document | 文稿 | 文档 | 文稿 is the macOS Documents folder; this is a generic document |
| Document pages | 文稿页面 | 文档页面 | same |
| Each profile has its own logins and cookies, so you can be signed in to two accounts at on… | 每个配置文件都有各自的登录信息和 Cookie，因此你可以同时登录两个账户。标签页会保留其打开时的配置文件。右键点按标签栏中的 + 可在指定配置文件中打开标签页。Bot 和「交给 Bot」只使用默认配置文件。 | 每个配置文件都有各自的登录信息和 Cookie，因此你可以同时登录两个账户。标签页会保留其打开时的配置文件。右键点按标签栏中的 + 可在指定配置文件中打开标签页。Bot 和「交给 Bot」只使用默认配置文件。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Edit source | 编辑源码 | 编辑源代码 | same |
| Editorial | 社论 | 杂志风格 | 社论 means 「editorial」 the newspaper piece, wrong sense; this is a design style |
| Exit Full Screen | 退出全屏 | 退出全屏幕 | macOS wording, matches the Enter item |
| Exit full screen | 退出全屏 | 退出全屏幕 | same |
| Forward a sentence | 转发一句话 | 下一句 | pairs with 上一句; 转发 means forward a message |
| Full screen | 全屏 | 全屏幕 | same |
| Go to file | 转到文件 | 前往文件 | Go to = 前往 |
| Go to file… | 转到文件… | 前往文件… | same |
| Go to page | 转到页面 | 前往页面 | same |
| It leaves the list. Unarchive it from the archive. Settings > General > Confirmations turn… | 它会离开列表。可在归档中取消归档。在「设置 > 通用 > 确认」中可关闭此提问。 | 它会离开列表。可在归档中取消归档。在「设置 > 通用 > 确认操作」中可关闭此提问。 | menu name must match the Confirmations label |
| Keep a work and a personal login for the same coding engine. Pick the account when you sta… | 为同一个编码引擎保留工作和个人两个登录信息。启动会话时选择账户，或告诉 Bot（「用我的工作 Claude」）。Tabs 从不读取登录信息：每个 CLI 把自己的登录信息保存在各自的文件夹中。OpenCode 和其他智能体没有账户。 | 为同一个编码引擎保留工作和个人两个登录信息。启动会话时选择账户，或告诉 Bot（「用我的工作 Claude」）。Tabs 从不读取登录信息：每个 CLI 把自己的登录信息保存在各自的文件夹中。OpenCode 和其他智能体没有账户。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Keep this passphrase safe. Without it, a restore on a new Mac cannot open the backup. Tabs… | 请妥善保管此口令。没有它，在新 Mac 上恢复时将无法打开备份。Tabs 不会存储它。 | 请妥善保管此密码短语。没有它，在新 Mac 上恢复时将无法打开备份。Tabs 不会存储它。 | passphrase = 密码短语 (as in the keychain sentence) |
| Keep watching until done | 持续关注直到完成 | 持续监视直到完成 | same |
| Keybindings | 快捷键 | 键盘快捷键 | glossary: shortcut = 键盘快捷键 |
| Labs holds switches for power users and features still being tried. They can change or go … | 「实验功能」包含供高级用户使用的开关和仍在试用的功能。它们可能会更改或移除，其中一些会让 Bot 拥有更大的权限范围。 | 「实验功能」包含供高级用户使用的开关和仍在试用的功能。它们可能会更改或移除，其中一些会让 Bot 拥有更大的权限范围。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Lean costs less and Generous remembers more. | 「节省」更省费用，「充裕」记得更多。 | 「节省」更省费用，「充裕」记得更多。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Let a Bot save "{name}"? | 让 Bot 保存「{name}」吗？ | 让 Bot 保存「{name}」吗？ | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Link an issue address | 关联议题地址 | 关联问题地址 | glossary: issue = 问题 |
| Link server | 链接服务器 | 关联服务器 | Link = 关联 elsewhere |
| Linked servers | 已链接的服务器 | 已关联的服务器 | same |
| Make Tabs the browser that opens links from other apps and local HTML files. macOS asks yo… | 让 Tabs 成为打开其他 App 的链接和本地 HTML 文件的浏览器。macOS 会请你确认。若要撤销，请在「系统设置」中选取其他浏览器。 | 让 Tabs 成为打开其他 App 的链接和本地 HTML 文件的浏览器。macOS 会请你确认。若要撤销，请在「系统设置」中选取其他浏览器。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Memory changes save as you make them. Bot settings save when you press Save. | 记忆的更改会随时保存。Bot 设置在你按下「存储」时保存。 | 记忆的更改会随改随存。Bot 设置在你点按「存储」时存储。 | Save = 存储 |
| Messages | 信息 | 消息 | glossary: message = 消息, not 信息 |
| Move to project… | 移至项目… | 移到项目… | matches 「移到」 |
| Name, e.g. Work | 名称，例如「工作」 | 名称，例如「工作」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| New Claude Code sessions compact at this many tokens; Off leaves it to Claude Code. | 新的 Claude Code 会话在达到此 token 数时压缩；「关闭」则交给 Claude Code 决定。 | 新的 Claude Code 会话在达到此 token 数时压缩；「关闭」则交给 Claude Code 决定。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| New commits were pushed. Open Files changed and load them first. | 已推送新的提交。请先打开「文件更改」并加载它们。 | 已推送新的提交。请先打开「文件更改」并加载它们。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| New sessions here start at Act on its own | 此处的新会话从「自动执行」开始 | 此处的新会话从「自动执行」开始 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No accounts yet. A field then offers Value or a 1Password reference such as op://vault/ite… | 还没有账户。字段会提供「值」或 1Password 引用（如 op://vault/item/field），并带有「检查」按钮。 | 还没有账户。字段会提供「值」或 1Password 引用（如 op://vault/item/field），并带有「检查」按钮。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No coding session to add it to. Use "Fix in a thread" to start one on this pull request. | 没有可加入的编码会话。请使用「在讨论串中修复」，在此拉取请求上新开一个。 | 没有可加入的编码会话。请使用「在讨论串中修复」，在此拉取请求上新开一个。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No file type opens by itself. Use a download’s menu, 「Always open files of this type」, to … | 没有文件类型会自动打开。请使用下载项菜单中的「始终打开此类型的文件」来添加。 | 没有文件类型会自动打开。请使用下载项菜单中的「始终打开此类型的文件」来添加。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No files yet. Drop one here or press Upload. | 还没有文件。把文件拖到这里，或点按「上传」。 | 还没有文件。把文件拖到这里，或点按「上传」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No image files in the Library yet. Use Upload image. | 资料库中还没有图像文件。请使用「上传图像」。 | 资料库中还没有图像文件。请使用「上传图像」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No model yet. Bots cannot reply until you add one in Settings, Models. | 还没有模型。在「设置」的「模型」中添加一个之前，Bot 无法回复。 | 还没有模型。在「设置」的「模型」中添加一个之前，Bot 无法回复。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No preview for this kind of file. Use Download to save it. | 此类文件无法预览。请使用「下载」来存储。 | 此类文件无法预览。请使用「下载」来存储。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No text changes. Keep marks it Reviewed. | 没有文本更改。点按「保持」会将其标为已审阅。 | 没有文本更改。点按「保持」会将其标为已审阅。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| No workflow files yet. New file starts from a small example. | 还没有工作流文件。「新建文件」会从一个小示例开始。 | 还没有工作流文件。「新建文件」会从一个小示例开始。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Not delivered | 未送达 | 未投递 | matches 已投递 / 投递记录 |
| Nothing matches these filters. Issues of your coding projects appear here; Linear, Jira an… | 没有符合这些筛选条件的项目。你的编码项目的 issue 会显示在这里；Linear、Jira 和更多仓库可在「设置」中连接。 | 没有符合这些筛选条件的项目。你的编码项目的问题会显示在这里；Linear、Jira 和更多仓库可在「设置」中连接。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same; glossary: issue = 问题 |
| Nothing to connect right now. You can add apps later in Settings, Connections. | 目前没有可连接的内容。你可以稍后在「设置」的「连接」中添加应用。 | 目前没有可连接的内容。你可以稍后在「设置」的「连接」中添加应用。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Nothing yet. Choose Always allow on an approval card to add one. | 还没有。在批准卡片上选择「始终允许」即可添加。 | 还没有。在批准卡片上选择「始终允许」即可添加。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Off by default. When on, sessions get the servers you approve below, next to the Tabs one.… | 默认关闭。开启后，会话会获得你在下方批准的服务器，与 Tabs 自带的服务器并列。会话处于「普通」模式时，每次调用仍会询问。 | 默认关闭。开启后，会话会获得你在下方批准的服务器，与 Tabs 自带的服务器并列。会话处于「普通」模式时，每次调用仍会询问。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Off until you pick an engine: "search for ..." then opens that engine in your browser. | 选择引擎前保持关闭：此后「search for ...」会在你的浏览器中用该引擎打开。 | 选择引擎前保持关闭：此后「search for ...」会在你的浏览器中用该引擎打开。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| On another computer, paste the address the browser ended on (or the code it shows), then F… | 在另一台电脑上，粘贴浏览器最终停留的地址（或它显示的代码），然后点按「完成登录」。 | 在另一台电脑上，粘贴浏览器最终停留的地址（或它显示的代码），然后点按「完成登录」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| On the Pull requests page, a squash merge drops recognised agent co-author and generated-b… | 在「拉取请求」页面，压缩合并会从提交消息中去掉已识别的智能体共同作者行和「由…生成」行。人类共同作者会保留。 | 在「拉取请求」页面，压缩合并会从提交消息中去掉已识别的智能体共同作者行和「由…生成」行。人类共同作者会保留。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Only when nothing would be lost: a worktree with uncommitted changes, unpushed commits or … | 仅在不会丢失任何内容时：有未提交更改、未推送提交或其中有其他会话的工作树会保留。可在「设置」的「编码」中更改默认值。 | 仅在不会丢失任何内容时：有未提交更改、未推送提交或其中有其他会话的工作树会保留。可在「设置」的「编码」中更改默认值。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open Accessibility | 打开「辅助功能」 | 打开「辅助功能」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open Apps | 打开「应用」 | 打开「应用」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open Connections | 打开「连接」 | 打开「连接」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open Models | 打开「模型」 | 打开「模型」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open Settings › Models | 打开「设置 › 模型」 | 打开「设置 › 模型」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open a file, then Edit to change it. Saved into the session's folder. | 先打开一个文件，再点按「编辑」进行更改。保存到会话所在的文件夹。 | 先打开一个文件，再点按「编辑」进行更改。存储到会话所在的文件夹。 | Save = 存储 |
| Open in Apps | 在「应用」中打开 | 在「应用」中打开 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open in the Diff view | 在「差异」视图中打开 | 在「差异」视图中打开 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Open issues | 打开 issue | 打开问题 | issue = 问题 |
| Open this commit in the Diff view | 在「差异」视图中打开此提交 | 在「差异」视图中打开此提交 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Opening and reading pull requests goes through each provider's own command line tool, or t… | 打开和读取拉取请求会通过各提供商自己的命令行工具，或通过下方保存的主机令牌进行。除 GitHub 外，其余都是对照模拟服务构建的，尚未对照真实账户验证。 | 打开和读取拉取请求会通过各提供商自己的命令行工具，或通过下方保存的主机 token 进行。除 GitHub 外，其余都是对照模拟服务构建的，尚未对照真实账户验证。 | glossary: token stays token |
| Opens Diff when a turn finishes with edits, Pull request when one is opened, and a subagen… | 在一轮结束且有编辑时打开「差异」，在打开拉取请求时打开「拉取请求」，在子智能体启动时于后台打开其时间线。你在此期间选好的面板不会被改动。 | 在一轮结束且有编辑时打开「差异」，在打开拉取请求时打开「拉取请求」，在子智能体启动时于后台打开其时间线。你在此期间选好的面板不会被改动。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Optional, e.g. Work | 可选，例如「工作」 | 可选，例如「工作」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Optional. Connect what you want Bots to use now. When something later needs an app, your B… | 可选。现在连接你想让 Bot 使用的内容。之后某项内容需要某个应用时，Bot 会询问并显示「连接」按钮。 | 可选。现在连接你想让 Bot 使用的内容。之后某项内容需要某个应用时，Bot 会询问并显示「连接」按钮。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Passphrase | 口令 | 密码短语 | passphrase = 密码短语 (as in the keychain sentence) |
| Passphrase (8+ characters) | 口令（至少 8 个字符） | 密码短语（至少 8 个字符） | passphrase = 密码短语 (as in the keychain sentence) |
| Passphrase (optional) | 口令（可选） | 密码短语（可选） | passphrase = 密码短语 (as in the keychain sentence) |
| Paused by Stop all | 已被「全部停止」暂停 | 已被「全部停止」暂停 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Plan first is on. Turn off | 「先制定计划」已开启。关闭 | 「先制定计划」已开启。关闭 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Pull request work and this repo's sessions run `gh` as this login. Its token is read from … | 拉取请求相关工作和此仓库的会话以此账号身份运行 `gh`。它的 token 在需要时从 gh 读取，绝不存储。 | 拉取请求相关工作和此仓库的会话以此账户身份运行 `gh`。它的 token 在需要时从 gh 读取，绝不存储。 | glossary: account = 账户 |
| Put a Home button between Reload and the address bar of every Browser tab. It opens the ho… | 在每个浏览器标签页的「重新加载」与地址栏之间放一个「主页」按钮。它会打开下方设置的主页，未设置时打开新标签页。 | 在每个浏览器标签页的「重新加载」与地址栏之间放一个「主页」按钮。它会打开下方设置的主页，未设置时打开新标签页。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Read+draft cannot send; Google's grant still allows sending, Tabs blocks it. Lowering a le… | 「读取+草稿」不能发送；Google 的授权仍允许发送，由 Tabs 拦截。降低级别会让 Tabs 立即停止使用，但在你移除账户或重新登录之前，Google 会保留较大的授权。 | 「读取+草稿」不能发送；Google 的授权仍允许发送，由 Tabs 拦截。降低级别会让 Tabs 立即停止使用，但在你移除账户或重新登录之前，Google 会保留较大的授权。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Reconnect opens Google's sign-in for {email} and replaces its saved sign-in. Signing in as… | 「重新连接」会打开 Google 登录页以登录 {email}，并替换其已保存的登录信息。若以其他账户登录，则会改为添加该账户。 | 「重新连接」会打开 Google 登录页以登录 {email}，并替换其已保存的登录信息。若以其他账户登录，则会改为添加该账户。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Refresh codes | 刷新代码 | 刷新配对码 | 「代码」 means source code; these are pairing codes |
| Removing {email} revokes Tabs's access (the token) and deletes its drafts, held and queued… | 移除 {email} 会撤销 Tabs 的访问权限（token），并删除其草稿、暂存和排队的电子邮件以及 Gmail 监听位置。按「确认移除」继续。 | 移除 {email} 会撤销 Tabs 的访问权限（token），并删除其草稿、暂存和排队的电子邮件以及 Gmail 监听位置。按「确认移除」继续。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Resume sends it on at the reset time, snooze waits for you, and stop ends the turn. | 「继续」会在重置时间发送，「推迟」会等你处理，「停止」会结束本回合。 | 「继续」会在重置时间发送，「推迟」会等你处理，「停止」会结束本回合。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Routine changes save as you make them. Bot settings save when you press Save. | 例行任务的更改会随改随存。Bot 设置在你点按「存储」时存储。 | 例行任务的更改会随改随存。Bot 设置在你点按「存储」时存储。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Run coding sessions on another agent that speaks ACP, in chats you are in. The agent decid… | 在其他支持 ACP 的智能体上运行编码会话，用于你参与的聊天。由智能体决定询问哪些操作，如果会话在「先询问」下跳过了请求，Tabs 会停止该会话。在聊天中说「用 gemini 处理这个」即可选择。 | 在其他支持 ACP 的智能体上运行编码会话，用于你参与的聊天。由智能体决定询问哪些操作，如果会话在「先询问」下跳过了请求，Tabs 会停止该会话。在聊天中说「用 gemini 处理这个」即可选择。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Runs coding sessions with your own Cursor sign-in, through Cursor's SDK. Tabs asks before … | 使用你自己的 Cursor 登录，通过 Cursor 的 SDK 运行编码会话。Tabs 会通过钩子在每条命令和每次编辑前询问，并以卡片开始每个会话，但无法从 Cursor 的 SDK 证实每条路径都会经过它，所以命令或编辑仍可能未经询问就运行；Tabs 一旦发现就会停止会话。Cursor 自己的沙盒已请求，但无法确认 | 使用你自己的 Cursor 登录，通过 Cursor 的 SDK 运行编码会话。Tabs 会通过钩子在每条命令和每次编辑前询问，并以卡片开始每个会话，但无法从 Cursor 的 SDK 证实每条路径都会经过它，所以命令或编辑仍可能未经询问就运行；Tabs 一旦发现就会停止会话。Cursor 自己的沙盒已请求，但无法确认 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Runs the rules above once. Preview lists what they would remove and removes nothing. | 运行一次上面的规则。「预览」会列出将被移除的内容，但不会移除任何内容。 | 运行一次上面的规则。「预览」会列出将被移除的内容，但不会移除任何内容。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Same as Settings ({v0}) | 与「设置」相同（{v0}） | 与「设置」相同（{v0}） | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Sandboxed | 已启用沙盒 | 已沙盒化 | matches 未沙盒化 |
| Screenshot saved | 截图已存储 | 截屏已存储 | glossary: screenshot = 截屏 |
| Screenshots saved from a Browser tab are deleted after this long, checked each time you ca… | 浏览器标签页中存储的截图会在这段时间后删除，每次截图时检查。 | 浏览器标签页中存储的截屏会在这段时间后删除，每次截屏时检查。 | glossary: screenshot = 截屏 |
| Scripts come from package.json: open it in Files | 脚本来自 package.json：在「文件」中打开 | 脚本来自 package.json：在「文件」中打开 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Search by title, or paste an issue address | 按标题搜索，或粘贴 issue 地址 | 按标题搜索，或粘贴问题地址 | issue = 问题 |
| Search issues | 搜索 issue | 搜索问题 | issue = 问题 |
| Search the web for 「{text}」 | 在网络上搜索「{text}」 | 在网络上搜索「{text}」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Secret providers | 密钥提供方 | 密钥提供商 | provider = 提供商 |
| Send captures to | 将捕获内容发送到 | 将截取内容发送到 | matches 截取 |
| Send test posts one real notification through {v0}, so it leaves this computer. | 「发送测试」会通过 {v0} 发出一条真实通知，因此会离开这台电脑。 | 「发送测试」会通过 {v0} 发出一条真实通知，因此会离开这台电脑。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Sending is turned off in Apps | 已在「应用」中关闭发送 | 已在「应用」中关闭发送 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Servers Claude Code loads, with the status it reports. Sign in opens the server's login in… | Claude Code 加载的服务器及其报告的状态。「登录」会在浏览器中打开该服务器的登录页。 | Claude Code 加载的服务器及其报告的状态。「登录」会在浏览器中打开该服务器的登录页。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Set up Claude Code or Codex in Settings → Models | 在「设置 → 模型」中设置 Claude Code 或 Codex | 在「设置 → 模型」中设置 Claude Code 或 Codex | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Set up in Settings | 在「设置」中设置 | 在「设置」中设置 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Settled "{title}" | 已归档「{title}」 | 已归档「{title}」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Sheet name | 表格名称 | 工作表名称 | same |
| Sheet tools | 表格工具 | 工作表工具 | same |
| Sheet {v0} / {length} | 表格 {v0} / {length} | 工作表 {v0} / {length} | same |
| Sheets | 表格 | 工作表 | same |
| Shortcuts at the foot of the sidebar. Settings always stays. Kept per computer. | 边栏底部的快捷入口。「设置」始终保留。每台电脑各自保存。 | 边栏底部的快捷入口。「设置」始终保留。每台电脑各自保存。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Show banked Claude and Codex resets on Limits, with Use reset. Claude resets read the CLI'… | 在「限额」中显示积攒的 Claude 和 Codex 重置次数，并提供「使用重置」。Claude 的重置会读取 CLI 的登录文件。未验证。 | 在「限额」中显示积攒的 Claude 和 Codex 重置次数，并提供「使用重置」。Claude 的重置会读取 CLI 的登录文件。未验证。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Sign in to Claude, Codex, Cursor or Grok in Settings > Models and their usage windows appe… | 在「设置」>「模型」中登录 Claude、Codex、Cursor 或 Grok 后，它们的用量窗口会显示在这里。 | 在「设置」>「模型」中登录 Claude、Codex、Cursor 或 Grok 后，它们的用量窗口会显示在这里。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Some areas have custom permissions{v0}. They are set under Approvals by area below. | 部分区域有自定义权限{v0}。它们在下方「按区域批准」中设置。 | 部分区域有自定义权限{v0}。它们在下方「按区域批准」中设置。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Source | 源码 | 源代码 | 源代码 used in View source |
| Start the window title with the chat's status, like Needs approval, and its name, so a scr… | 让窗口标题以聊天状态（如「需要批准」）和名称开头，这样切换 App 时旁白会先读出它们。任务栏和屏幕共享也能看到。 | 让窗口标题以聊天状态（如「需要批准」）和名称开头，这样切换 App 时旁白会先读出它们。任务栏和屏幕共享也能看到。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Status only says Working, Needs approval and Done. Status and messages also reads each mes… | 「仅状态」只播报「工作中」「需要批准」和「完成」。「状态和消息」还会读出 Bot 在最后一条之前完成的每条消息。「全部」会加上每个步骤。推理内容从不朗读。 | 「仅状态」只播报「工作中」「需要批准」和「完成」。「状态和消息」还会读出 Bot 在最后一条之前完成的每条消息。「全部」会加上每个步骤。推理内容从不朗读。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Steer hands a message you send to the running turn at its next step. Queue waits for the t… | 「引导」会在下一步把你发送的消息交给正在运行的回合。「排队」会等回合结束。适用于回车键；「发送」旁边的按钮始终会标明其作用。 | 「引导」会在下一步把你发送的消息交给正在运行的回合。「排队」会等回合结束。适用于回车键；「发送」旁边的按钮始终会标明其作用。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Steps run as under Skip permissions. | 各步骤按「跳过权限确认」的方式运行。 | 各步骤按「跳过权限确认」的方式运行。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Stop watching this pull request | 停止关注此拉取请求 | 停止监视此拉取请求 | same |
| Stopped at the viewer's limit; Save has the whole file. | 已在查看器的上限处停止；「存储」会保存整个文件。 | 已在查看器的上限处停止；「存储」会存储整个文件。 | Save = 存储 |
| Submit review | 提交审查 | 提交审阅 | review = 审阅 |
| Switch off a server for this project's sessions: one from your Claude Code setup or one sh… | 为此项目的会话关闭某个服务器：来自你的 Claude Code 配置，或在「设置」>「工具」中共享的服务器。若只想把服务器提供给部分项目，请使用「设置」>「工具」中该服务器的项目列表。 | 为此项目的会话关闭某个服务器：来自你的 Claude Code 配置，或在「设置」>「工具」中共享的服务器。若只想把服务器提供给部分项目，请使用「设置」>「工具」中该服务器的项目列表。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| System follows the OS between your light and dark themes. Light and Dark pin one. ⌘⌥⇧A cyc… | 「跟随系统」会随操作系统在浅色和深色主题之间切换。「浅色」和「深色」则固定其一。⌘⌥⇧A 可循环切换模式。 | 「跟随系统」会随操作系统在浅色和深色主题之间切换。「浅色」和「深色」则固定其一。⌘⌥⇧A 可循环切换模式。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Tabs cannot use the microphone. Allow it in System Settings > Privacy & Security > Microph… | Tabs 无法使用麦克风。请在「系统设置」>「隐私与安全性」>「麦克风」中允许。 | Tabs 无法使用麦克风。请在「系统设置」>「隐私与安全性」>「麦克风」中允许。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Tabs does not start a program just to list its tools. Each call still asks you while a ses… | Tabs 不会仅为列出工具而启动程序。会话处于「普通」模式时，每次调用仍会询问你；读取过不受信任内容的会话每次都会询问。 | Tabs 不会仅为列出工具而启动程序。会话处于「普通」模式时，每次调用仍会询问你；读取过不受信任内容的会话每次都会询问。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Tabs keeps chats, files and keys on your computer. Only what you send to a model provider … | Tabs 把聊天、文件和密钥保存在你的电脑上。只有你发送给所选模型提供商的内容才会离开电脑。iPhone App 可在「连接」中与这台 Mac 配对。 | Tabs 把聊天、文件和密钥保存在你的电脑上。只有你发送给所选模型提供商的内容才会离开电脑。iPhone App 可在「连接」中与这台 Mac 配对。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Text in the boxes below and slide order can be changed here; layout, images and charts are… | 下方文本框中的文字和幻灯片顺序可以在此更改；版式、图像和图表在此仅供查看，如需完整编辑，请使用「用默认 App 打开」。每次存储都会生成新版本。 | 下方文本框中的文字和幻灯片顺序可以在此更改；版式、图像和图表在此仅供查看，如需完整编辑，请使用「用默认 App 打开」。每次存储都会生成新版本。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Text, bold, italic and headings can be edited here, in place; layout, tables, pictures, li… | 文字、粗体、斜体和标题可以在此就地编辑；版式、表格、图片、链接和字段不会更改。每次存储都会生成新版本。其他内容请使用「用默认 App 打开」。 | 文字、粗体、斜体和标题可以在此就地编辑；版式、表格、图片、链接和字段不会更改。每次存储都会生成新版本。其他内容请使用「用默认 App 打开」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The Bot can use these without ever seeing them. Turn Vault on for a Bot under "Used by". | Bot 可以使用这些内容，但永远看不到它们。请在「使用者」下为 Bot 开启保险库。 | Bot 可以使用这些内容，但永远看不到它们。请在「使用者」下为 Bot 开启保险库。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The Tabs browser is a separate Chrome that only {name} uses, with its own profile. It is o… | Tabs 浏览器是仅供 {name} 使用的独立 Chrome，拥有自己的配置文件。在「App」中开启前它保持关闭，并且只打开公开网站。 | Tabs 浏览器是仅供 {name} 使用的独立 Chrome，拥有自己的配置文件。在「App」中开启前它保持关闭，并且只打开公开网站。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The address Home opens in the same tab. Leave empty for the New tab page. | 「主页」在同一标签页中打开的地址。留空则使用新标签页。 | 「主页」在同一标签页中打开的地址。留空则使用新标签页。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The clock in message times, notices and lists. System follows your computer. | 消息时间、通知和列表中使用的时钟制式。「跟随系统」则与你的电脑一致。 | 消息时间、通知和列表中使用的时钟制式。「跟随系统」则与你的电脑一致。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The daily brief is a routine on your main Bot: run, pause or delete it in its Routines lis… | 每日简报是主 Bot 上的一项例行任务：可在其「例行任务」列表中运行、暂停或删除，也可让 Bot 更改时间或涵盖内容。 | 每日简报是主 Bot 上的一项例行任务：可在其「例行任务」列表中运行、暂停或删除，也可让 Bot 更改时间或涵盖内容。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The language of menus, Settings and the Library. System follows your computer; anything no… | 菜单、设置和资料库使用的语言。「跟随系统」则与你的电脑一致；尚未翻译的内容保持英文。 | 菜单、设置和资料库使用的语言。「跟随系统」则与你的电脑一致；尚未翻译的内容保持英文。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The main Bot hands requests to the best Bot or crew and shows an "→ Asked Budget" card. | 主 Bot 会把请求交给最合适的 Bot 或 Crew，并显示「→ 已询问 Budget」卡片。 | 主 Bot 会把请求交给最合适的 Bot 或 Crew，并显示「→ 已询问 Budget」卡片。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The model that writes a session's review guide when you press Write guide, and extra instr… | 点按「撰写指南」时用于撰写会话审阅指南的模型，以及给它的额外指令。未设置时使用后台模型。 | 点按「撰写指南」时用于撰写会话审阅指南的模型，以及给它的额外指令。未设置时使用后台模型。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The monitor could not read the process list{v0}. It has failed {n} times in a row. Retry m… | {"other":"监视器无法读取进程列表{v0}。已连续失败 {n} 次。点按「重试监视器」会立即再试。"} | {"other":"监视器无法读取进程列表{v0}。已连续失败 {n} 次。点按「重试监视器」会立即再试。"} | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The next session joins "{name}" | 下一个会话将加入「{name}」 | 下一个会话将加入「{name}」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The order of project folders when sessions are grouped by project: by last activity (defau… | 按项目分组会话时项目文件夹的顺序：按最近活动（默认）、按创建时间，或你自己的顺序（每个文件夹的菜单中有「上移」和「下移」；保存在这台电脑上）。 | 按项目分组会话时项目文件夹的顺序：按最近活动（默认）、按创建时间，或你自己的顺序（每个文件夹的菜单中有「上移」和「下移」；保存在这台电脑上）。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The other colours are derived from these two. Switch to Advanced to set each one. | 其他颜色由这两种派生而来。切换到「高级」可逐个设置。 | 其他颜色由这两种派生而来。切换到「高级」可逐个设置。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The owner's account from Source control, else the active gh login | 来自「版本控制」的所有者账户，否则使用当前的 gh 登录 | 来自「版本控制」的所有者账户，否则使用当前的 gh 登录 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The session moves to Settled once its pull request is merged or closed. | 其拉取请求合并或关闭后，会话会移到「已归档」。 | 其拉取请求合并或关闭后，会话会移到「已归档」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| The voice that reads replies on this Mac. Automatic picks the most natural one installed. | 在这台 Mac 上朗读回复的声音。「自动」会选择已安装的声音中最自然的一个。 | 在这台 Mac 上朗读回复的声音。「自动」会选择已安装的声音中最自然的一个。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Themes published from this computer's themes folder with the tabs theme command, or by a B… | 通过 tabs theme 命令从这台电脑的主题文件夹发布的主题，或由你批准的 Bot 发布的主题。「使用」会切换到其中一个；「关注」会保持更新；「复制」会生成你自己的副本。 | 通过 tabs theme 命令从这台电脑的主题文件夹发布的主题，或由你批准的 Bot 发布的主题。「使用」会切换到其中一个；「关注」会保持更新；「拷贝」会生成你自己的副本。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same; button label is Copy = 拷贝 |
| This Bot's own turns. Helpers (subagents) and the live activity line are billed separately… | 此 Bot 自己的回合。助手（子智能体）和实时活动行单独计费；请参阅「用量」。 | 此 Bot 自己的回合。助手（子智能体）和实时活动行单独计费；请参阅「用量」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| This file type opens view-only. Use Open in default app to edit it. | 此文件类型只能查看。请使用「用默认应用打开」进行编辑。 | 此文件类型只能查看。请使用「用默认应用打开」进行编辑。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| This folder is empty. Drop a file here, or use Upload or New note. | 此文件夹为空。把文件拖到这里，或使用「上传」或「新建笔记」。 | 此文件夹为空。把文件拖到这里，或使用「上传」或「新建笔记」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| This page is a file in Tabs, so a Bot’s browser cannot open it. Use Ask instead. | 此页面是 Tabs 内的文件，Bot 的浏览器无法打开。请改用「询问」。 | 此页面是 Tabs 内的文件，Bot 的浏览器无法打开。请改用「询问」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| This program will run on your Mac with your user's access. It will be labelled "Not sandbo… | 此程序将在你的 Mac 上以你的用户权限运行。它会被标为「未沙盒化」。 | 此程序将在你的 Mac 上以你的用户权限运行。它会被标为「未沙盒化」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| This server asks you to sign in. Sign in opens its page in your browser; Tabs keeps the to… | 此服务器要求你登录。点按「登录」会在浏览器中打开其页面；Tabs 会加密保存 token，且绝不会向 Bot 显示。 | 此服务器要求你登录。点按「登录」会在浏览器中打开其页面；Tabs 会加密保存 token，且绝不会向 Bot 显示。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| This switch covers every Bot. The Proactivity tab sets this Bot's own heartbeat. | 此开关适用于所有 Bot。「主动性」标签页设置此 Bot 自己的心跳。 | 此开关适用于所有 Bot。「主动性」标签页设置此 Bot 自己的心跳。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Thread ID | 会话 ID | 讨论串 ID | thread = 讨论串, not 会话 |
| Thread groups | 会话分组 | 讨论串分组 | thread = 讨论串, not 会话 |
| Trusted: new sessions start at Act on its own | 已信任：新会话以「自行执行」开始 | 已信任：新会话以「自行执行」开始 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Turn it on | 启用 | 开启 | same |
| Turn off | 停用 | 关闭 | same |
| Turn on | 启用 | 开启 | one set of on/off verbs: 开启/关闭, as in 开启访问 |
| Turn on Dev mode in Settings for the raw error | 在「设置」中打开 Dev mode 以查看原始错误 | 在「设置」中打开 Dev mode 以查看原始错误 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Turn on Library backup and choose its account to see what is in Drive. | 打开资料库备份并选择其账户，即可查看 Drive 中的内容。 | 开启资料库备份并选择其账户，即可查看 Drive 中的内容。 | 开启 for turn on |
| Turn on Use devices in Settings > Devices, install Xcode and create a simulator, then reop… | 请在「设置 > 设备」中打开「使用设备」，安装 Xcode 并创建模拟器，然后重新打开此面板。 | 请在「设置 > 设备」中打开「使用设备」，安装 Xcode 并创建模拟器，然后重新打开此面板。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Turn on Use devices in the Simulator plugin settings first. | 请先在「模拟器」插件设置中打开「使用设备」。 | 请先在「模拟器」插件设置中打开「使用设备」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Ungrouped "{name}" | 已取消分组「{name}」 | 已取消分组「{name}」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Unpin | 取消置顶 | 取消固定 | Pin = 固定; unpin was 取消置顶 |
| Unpin (move back to tabs) | 取消置顶（移回标签页） | 取消固定（移回标签页） | Pin = 固定; unpin was 取消置顶 |
| Unpin this session? | 要取消置顶此会话吗？ | 要取消固定此会话吗？ | Pin = 固定; unpin was 取消置顶 |
| Unpin this site? | 要取消置顶此网站吗？ | 要取消固定此网站吗？ | Pin = 固定; unpin was 取消置顶 |
| Unpin {v0} sessions? | 要取消置顶 {v0} 个会话吗？ | 要取消固定 {v0} 个会话吗？ | Pin = 固定; unpin was 取消置顶 |
| Unpin {v0}? | 要取消置顶 {v0} 吗？ | 要取消固定 {v0} 吗？ | Pin = 固定; unpin was 取消置顶 |
| Unpinned {what} | 已取消置顶 {what} | 已取消固定 {what} | Pin = 固定; unpin was 取消置顶 |
| Unsaved changes | 未保存的更改 | 未存储的更改 | Save = 存储 |
| Use my API key keeps replies going and bills the key. Stop pauses replies with a note inst… | 「使用我的 API 密钥」会让回复继续，并向该密钥计费。「停止」会暂停回复并给出提示，不产生费用。 | 「使用我的 API 密钥」会让回复继续，并向该密钥计费。「停止」会暂停回复并给出提示，不产生费用。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Used for words typed in the address bar and the Open box. | 用于在地址栏和「打开」框中输入的文字。 | 用于在地址栏和「打开」框中输入的文字。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Wait shows a reply once it is finished. Paragraphs shows each finished paragraph or code b… | 「等待」会在回复完成后再显示。「段落」会在每个段落或代码块完成时显示它（Dev mode 始终显示实时文字）。 | 「等待」会在回复完成后再显示。「段落」会在每个段落或代码块完成时显示它（Dev mode 始终显示实时文字）。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Wake phrase "Hey Tabby" | 唤醒词「Hey Tabby」 | 唤醒词「Hey Tabby」 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Watch | 关注 | 监视 | Watch = 监视 (Follow = 关注 is a different verb) |
| Watch and drive an iOS Simulator beside your work. Needs Use devices in Settings > Devices… | 在工作旁观看并操作 iOS 模拟器。需要在「设置 > 设备」中打开「使用设备」。Bot 的设备工具需要「智能体可使用设备」，并会在点按或输入前询问。 | 在工作旁观看并操作 iOS 模拟器。需要在「设置 > 设备」中打开「使用设备」。Bot 的设备工具需要「智能体可使用设备」，并会在点按或输入前询问。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Watch this pull request | 关注此拉取请求 | 监视此拉取请求 | same |
| Watches | 关注项 | 监视项 | same |
| We make a long random address (a "topic") only you know. In ntfy, tap + and subscribe to i… | 我们会生成一个只有你知道的长随机地址（「主题」）。在 ntfy 中点按 +，然后订阅它。 | 我们会生成一个只有你知道的长随机地址（「主题」）。在 ntfy 中点按 +，然后订阅它。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Webhooks are off. Turn on "Let other apps start routines" in {advanced}. | Webhook 已关闭。请在 {advanced} 中打开「允许其他应用启动例行任务」。 | Webhook 已关闭。请在 {advanced} 中打开「允许其他应用启动例行任务」。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| What a new Browser tab's device toolbar starts as. Fill leaves the page at the size of the… | 新建浏览器标签页的设备工具栏的初始状态。「填充」会让页面保持标签页的大小。 | 新建浏览器标签页的设备工具栏的初始状态。「填充」会让页面保持标签页的大小。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| What to watch | 关注什么 | 监视什么 | same |
| Where Bots run commands and files when they don't pick a computer. Auto uses the cloud com… | Bot 未选择电脑时，在哪里运行命令和存放文件。「自动」使用云端电脑，仅在任务需要时才使用本地电脑。Bot 可在自己的设置中另行选择。 | Bot 未选择电脑时，在哪里运行命令和存放文件。「自动」使用云端电脑，仅在任务需要时才使用本地电脑。Bot 可在自己的设置中另行选择。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Where code blocks, diffs and file previews start. Each one still has its own Wrap switch. | 代码块、差异和文件预览的初始位置。每一项仍有自己的「换行」开关。 | 代码块、差异和文件预览的初始位置。每一项仍有自己的「换行」开关。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Where the Bot's scripts run. The server sandbox works for every Bot, with no network, file… | Bot 的脚本在哪里运行。服务器沙盒适用于每个 Bot，无网络、文件或密钥，前提是 {v0} 支持。「Bot 的电脑」需要为此 Bot 开启 Bot 电脑。如果第一个不可用，则使用另一个。 | Bot 的脚本在哪里运行。服务器沙盒适用于每个 Bot，无网络、文件或密钥，前提是 {v0} 支持。「Bot 的电脑」需要为此 Bot 开启 Bot 电脑。如果第一个不可用，则使用另一个。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Where this Bot runs commands and files when it does not pick a computer. Cloud is the comp… | 此 Bot 未选择电脑时，在哪里运行命令和存放文件。「云端」是服务器所在的电脑；「本地」是你使用 Tabs 的地方。「自动」（在设置中）使用云端，仅在任务需要时才使用本地。 | 此 Bot 未选择电脑时，在哪里运行命令和存放文件。「云端」是服务器所在的电脑；「本地」是你使用 Tabs 的地方。「自动」（在设置中）使用云端，仅在任务需要时才使用本地。 | one quote style: 「」 as macOS uses (curly quotes were 133 vs 29 corner); same |
| Which CLI runs this Bot's coding sessions. The default is in {codingAgents}. | 由哪个 CLI 运行此 Bot 的编程会话。默认值在 {codingAgents} 中。 | 由哪个 CLI 运行此 Bot 的编码会话。默认值在 {codingAgents} 中。 | coding = 编码 (66 vs 14) |
| Which CLI runs your Bots' coding sessions. A Bot can pick its own in its settings. | 由哪个 CLI 运行你的 Bot 的编程会话。Bot 可在自己的设置中另选。 | 由哪个 CLI 运行你的 Bot 的编码会话。Bot 可在自己的设置中另选。 | coding = 编码 (66 vs 14) |
| With tool calls shown: keep every one, only the ones that failed (a call stays visible whi… | 显示工具调用时：全部保留、只保留失败的（调用运行期间仍会显示），或专注模式：只显示你的消息和每回合的最后一条回复。适用于 Bot 聊天和编程会话；批准、问题和错误始终显示。在上方关闭工具调用可全部隐藏。 | 显示工具调用时：全部保留、只保留失败的（调用运行期间仍会显示），或专注模式：只显示你的消息和每回合的最后一条回复。适用于 Bot 聊天和编码会话；批准、问题和错误始终显示。在上方关闭工具调用可全部隐藏。 | coding = 编码 (66 vs 14) |
| {length} coding sessions started | 已启动 {length} 个编程会话 | 已启动 {length} 个编码会话 | coding = 编码 (66 vs 14) |
