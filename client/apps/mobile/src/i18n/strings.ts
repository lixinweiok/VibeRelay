export type TranslationKey =
  | "common.current"
  | "common.cancel"
  | "common.save"
  | "common.close"
  | "common.offline"
  | "common.checking"
  | "common.connected"
  | "common.refresh"
  | "common.archived"
  | "common.settings"
  | "common.newChat"
  | "common.delete"
  | "common.edit"
  | "common.enable"
  | "common.disable"
  | "common.loading"
  | "common.back"
  | "common.ok"
  // Backend picker
  | "backendPicker.title"
  | "backendPicker.subtitle"
  | "backendPicker.closeLabel"
  | "backendPicker.codexDescription"
  | "backendPicker.dshDescription"
  | "backendPicker.currentMode"
  // Connection banner
  | "banner.connectedTo"
  | "banner.checking"
  | "banner.offline"
  | "banner.connectingToComputer"
  | "banner.reconnectingToComputer"
  | "banner.waitingForComputer"
  | "banner.connectToComputer"
  | "banner.notPairedYet"
  | "banner.pairThisPhone"
  | "banner.pairIntro"
  | "banner.step1Title"
  | "banner.step1Body"
  | "banner.step2Title"
  | "banner.step2Body"
  | "banner.step3Title"
  | "banner.step3Body"
  | "banner.scanPairQr"
  | "banner.openPanel"
  | "banner.refresh"
  // Timeline
  | "timeline.empty"
  | "timeline.expandFull"
  | "timeline.loadingEarlier"
  // Drawer
  | "drawer.closeMenu"
  | "drawer.newChat"
  | "drawer.openSettings"
  | "drawer.showConversations"
  | "drawer.hideConversations"
  | "drawer.openConversations"
  | "drawer.openSearch"
  | "drawer.pinned"
  | "drawer.connectedComputer"
  | "drawer.phoneWork"
  | "drawer.archiveThread"
  | "drawer.archiveThreadConfirmTitle"
  | "drawer.archiveThreadConfirmBody"
  | "drawer.renameThread"
  | "drawer.renameThreadPlaceholder"
  | "drawer.renameThreadSubtitle"
  | "drawer.pinThread"
  | "drawer.unpinThread"
  | "drawer.threadActions"
  | "drawer.cancelRename"
  | "drawer.saveName"
  | "drawer.noMatchingConversations"
  | "drawer.noChatsInWorkspace"
  | "drawer.chooseDirectory"
  | "drawer.creatingNewChat"
  | "drawer.refreshList"
  | "drawer.closeSheet"
  | "drawer.showMore"
  | "drawer.projects"
  | "drawer.parentFolder"
  | "drawer.loadingFolders"
  | "drawer.noFolders"
  | "drawer.createHere"
  | "drawer.openFolder"
  // Composer
  | "composer.send"
  | "composer.sendLabel"
  | "composer.clearInput"
  | "composer.inputPlaceholder"
  | "composer.addMenu"
  | "composer.stopThinking"
  | "composer.thinking"
  | "composer.newChat"
  | "composer.attachments"
  | "composer.skills"
  | "composer.sendRunning"
  | "composer.needServer"
  | "composer.planPlaceholder"
  | "composer.placeholder"
  | "composer.planModeOn"
  | "composer.planModeOff"
  | "composer.planMode"
  | "composer.stop"
  | "composer.addContext"
  | "composer.addImage"
  | "composer.image"
  | "composer.openingGallery"
  | "composer.chooseImage"
  // Chat screen
  | "chat.modelPickerTitle"
  | "chat.newChatTitle"
  | "chat.collaborationMode"
  | "chat.backendPickerRequest"
  | "chat.switchAi"
  | "chat.copy"
  | "chat.copied"
  | "chat.rewind"
  // Settings
  | "settings.title"
  | "settings.account"
  | "settings.language"
  | "settings.languageLabel"
  | "settings.languageSubtitle"
  | "settings.zhHans"
  | "settings.english"
  | "settings.connectedComputerSection"
  | "settings.remoteControl"
  | "settings.remoteControlSubtitle"
  | "settings.wifiControl"
  | "settings.wifiControlSubtitle"
  | "settings.autoFocusDesktop"
  | "settings.autoFocusDesktopSubtitle"
  | "settings.usageLimit"
  | "settings.usageLimitSubtitle"
  | "settings.notifications"
  | "settings.notificationsSubtitle"
  | "settings.roundComplete"
  | "settings.roundCompleteSubtitle"
  | "settings.needAction"
  | "settings.needActionSubtitle"
  | "settings.pushNotification"
  | "settings.pushNotificationSubtitle"
  | "settings.robotNotifications"
  | "settings.robotNotificationsSubtitle"
  | "settings.telegram"
  | "settings.wecom"
  | "settings.feishu"
  | "settings.dingtalk"
  | "settings.editRobot"
  | "settings.robotCodePlaceholder"
  | "settings.robotConfigTitle"
  | "settings.robotConfigSubtitle"
  | "settings.saveAndEnable"
  | "settings.deleteRobot"
  | "settings.agentSwitch"
  | "settings.agentSwitchSubtitle"
  | "settings.currentlyUsing"
  | "settings.switchToCodex"
  | "settings.switchToDsh"
  | "settings.signOut"
  | "settings.signOutTitle"
  | "settings.signOutConfirm"
  | "settings.version"
  | "settings.checkUpdate"
  | "settings.noUpdate"
  | "settings.about"
  | "settings.session"
  | "settings.backendMode"
  | "settings.backendModeSubtitle"
  | "settings.darkMode"
  | "settings.lightMode"
  | "settings.theme"
  | "settings.server"
  | "settings.connected"
  | "settings.notConnected"
  | "settings.checkingUsage"
  | "settings.usageUnavailable"
  | "settings.currentAddress"
  | "settings.use"
  | "settings.pairFirst"
  | "settings.pushOnlyGeneric"
  | "settings.pushUnsupported"
  | "settings.robotIntro"
  | "settings.desktopRemoteControl"
  // Pro / license
  | "pro.title"
  | "pro.badge"
  | "pro.freePlan"
  | "pro.expiresAt"
  | "pro.permanent"
  | "pro.enterCode"
  | "pro.codePlaceholder"
  | "pro.activate"
  | "pro.activating"
  | "pro.enterCodeHint"
  | "pro.activated"
  | "pro.activateFailed"
  | "pro.benefitRemote"
  | "pro.benefitBots"
  | "pro.benefitDevices"
  | "pro.iapNotice"
  | "pro.remoteGateTitle"
  | "pro.remoteGateMessage"
  | "pro.botGateTitle"
  | "pro.botGateMessage"
  | "pro.deviceGateTitle"
  | "pro.deviceGateMessage"
  | "pro.statusCardHint"
  | "pro.buyCard"
  | "pro.buyCardSoon"
  | "pro.activateCard"
  | "pro.activateIntro"
  | "pro.renewalHint"
  | "pro.alreadyProTitle"
  | "pro.alreadyProMessage"
  | "pro.heroTitle"
  | "pro.heroSubtitle"
  | "pro.statusFreeHint"
  | "pro.downgradedTitle"
  | "pro.downgradedNotice"
  | "pro.pairFirstHint";

type StringMap = Record<TranslationKey, string>;

const zh: StringMap = {
  "common.current": "当前",
  "common.cancel": "取消",
  "common.save": "保存",
  "common.close": "关闭",
  "common.offline": "离线",
  "common.checking": "检查中",
  "common.connected": "已连接",
  "common.refresh": "刷新",
  "common.archived": "已归档",
  "common.settings": "设置",
  "common.newChat": "新建会话",
  "common.delete": "删除",
  "common.edit": "编辑",
  "common.enable": "启用",
  "common.disable": "停用",
  "common.loading": "加载中",
  "common.back": "返回",
  "common.ok": "好的",
  "backendPicker.title": "选择要控制的 AI",
  "backendPicker.subtitle": "选择后进入主界面，将读取对应 AI 的聊天文件。",
  "backendPicker.closeLabel": "关闭选择",
  "backendPicker.codexDescription": "读取电脑上 Codex 的会话文件，走快捷键控制，即现有整套连接电脑流程。",
  "backendPicker.dshDescription": "读取电脑上 DeepSeek Harness 的会话文件，通过隧道连接，复用全部聊天与通知功能。",
  "backendPicker.currentMode": "当前模式：{backend}",
  "banner.connectedTo": "已连接 · {name}",
  "banner.checking": "检查中 · {name}",
  "banner.offline": "离线 · {name}",
  "banner.connectingToComputer": "正在连接到你的电脑",
  "banner.reconnectingToComputer": "正在重新连接到你的电脑",
  "banner.waitingForComputer": "等待连接 {name}",
  "banner.connectToComputer": "连接到你的电脑",
  "banner.notPairedYet": "尚未配对电脑",
  "banner.pairThisPhone": "配对这台手机",
  "banner.pairIntro": "在电脑上打开服务面板，用手机扫描二维码，然后在服务面板上批准。",
  "banner.step1Title": "启动中继服务器",
  "banner.step1Body": "确保电脑上已运行 deepseek遥控器（已在运行可跳过）：",
  "banner.step2Title": "打开服务面板",
  "banner.step2Body": "在电脑浏览器打开启动时显示的服务面板地址（http://电脑IP:8787），页面中会显示配对二维码。手机和电脑需在同一个 Wi-Fi。",
  "banner.step3Title": "扫描并批准",
  "banner.step3Body": "用手机 App 扫描服务面板上的二维码，然后在电脑的服务面板上点击「批准」按钮。",
  "banner.scanPairQr": "扫描连接二维码",
  "banner.openPanel": "打开服务面板",
  "banner.refresh": "刷新状态",
  "timeline.empty": "发送消息，开始新的对话。",
  "timeline.expandFull": "展开全文（共 {count} 字）",
  "timeline.loadingEarlier": "正在加载更早的消息…",
  "drawer.closeMenu": "关闭菜单",
  "drawer.newChat": "新建会话",
  "drawer.openSettings": "打开设置",
  "drawer.showConversations": "显示会话列表",
  "drawer.hideConversations": "隐藏会话列表",
  "drawer.openConversations": "打开会话列表",
  "drawer.openSearch": "打开会话搜索",
  "drawer.pinned": "Pinned",
  "drawer.connectedComputer": "连接电脑",
  "drawer.phoneWork": "手机工作",
  "drawer.archiveThread": "归档",
  "drawer.archiveThreadConfirmTitle": "归档会话？",
  "drawer.archiveThreadConfirmBody": "会话 \"{title}\" 将从该工作区移除。",
  "drawer.renameThread": "重命名会话",
  "drawer.renameThreadPlaceholder": "会话标题",
  "drawer.renameThreadSubtitle": "为此会话选择一个清晰的标题。",
  "drawer.pinThread": "置顶会话",
  "drawer.unpinThread": "取消置顶会话",
  "drawer.threadActions": "会话操作",
  "drawer.cancelRename": "取消重命名会话",
  "drawer.saveName": "保存会话名称",
  "drawer.noMatchingConversations": "No matching conversations",
  "drawer.noChatsInWorkspace": "No chats in this workspace",
  "drawer.chooseDirectory": "选择工作目录",
  "drawer.creatingNewChat": "新建会话",
  "drawer.refreshList": "刷新会话列表",
  "drawer.closeSheet": "关闭",
  "drawer.showMore": "显示更多",
  "drawer.projects": "项目",
  "drawer.parentFolder": "上级文件夹",
  "drawer.loadingFolders": "正在加载文件夹…",
  "drawer.noFolders": "这里没有文件夹",
  "drawer.createHere": "在此新建会话",
  "drawer.openFolder": "打开文件夹",
  "composer.send": "发送",
  "composer.sendLabel": "发送消息",
  "composer.clearInput": "清空输入",
  "composer.inputPlaceholder": "输入消息",
  "composer.addMenu": "打开添加菜单",
  "composer.stopThinking": "停止思考",
  "composer.thinking": "思考中",
  "composer.newChat": "新建会话",
  "composer.attachments": "附件",
  "composer.skills": "技能",
  "composer.sendRunning": "发送当前输入",
  "composer.needServer": "请先连接 deepseek遥控器 服务器",
  "composer.planPlaceholder": "让 Codex 制定计划，试试 $skills 或 @files。",
  "composer.placeholder": "向 Codex 提问，试试 $skills 或 @files。",
  "composer.planModeOn": "计划模式已开启",
  "composer.planModeOff": "关闭计划模式",
  "composer.planMode": "计划模式",
  "composer.stop": "停止",
  "composer.addContext": "添加上下文",
  "composer.addImage": "从相册添加图片",
  "composer.image": "图片",
  "composer.openingGallery": "正在打开相册",
  "composer.chooseImage": "从相册选择图片",
  "chat.modelPickerTitle": "选择模型",
  "chat.newChatTitle": "新建会话",
  "chat.collaborationMode": "协作模式",
  "chat.backendPickerRequest": "选择要控制的 AI",
  "chat.switchAi": "切换 AI",
  "chat.copy": "复制",
  "chat.copied": "已复制",
  "chat.rewind": "回退",
  "settings.title": "设置",
  "settings.account": "账户",
  "settings.language": "语言",
  "settings.languageLabel": "Language",
  "settings.languageSubtitle": "选择应用显示语言。",
  "settings.zhHans": "简体中文",
  "settings.english": "English",
  "settings.connectedComputerSection": "已连接电脑",
  "settings.remoteControl": "远程控制",
  "settings.remoteControlSubtitle": "通过公网隧道连接电脑（需要电脑端已配置中继）。",
  "settings.wifiControl": "本地 WiFi 控制",
  "settings.wifiControlSubtitle": "仅在同一 Wi-Fi 下连接电脑。",
  "settings.autoFocusDesktop": "自动聚焦桌面",
  "settings.autoFocusDesktopSubtitle": "手机操作时自动把窗口带到前台",
  "settings.usageLimit": "用量限制",
  "settings.usageLimitSubtitle": "设置每月用量上限，超出后暂停自动回答。",
  "settings.notifications": "通知",
  "settings.notificationsSubtitle": "回合完成和需要操作时推送提醒。",
  "settings.roundComplete": "回合完成",
  "settings.roundCompleteSubtitle": "AI 回答完成时推送。",
  "settings.needAction": "需要操作",
  "settings.needActionSubtitle": "需要你批准或输入时推送。",
  "settings.pushNotification": "推送通知",
  "settings.pushNotificationSubtitle": "通过手机推送接收通知。",
  "settings.robotNotifications": "机器人通知",
  "settings.robotNotificationsSubtitle": "配置飞书、企业微信、钉钉或 Telegram 接收通知。",
  "settings.telegram": "Telegram",
  "settings.wecom": "企业微信",
  "settings.feishu": "飞书",
  "settings.dingtalk": "钉钉",
  "settings.editRobot": "编辑",
  "settings.robotCodePlaceholder": "请输入机器人码",
  "settings.robotConfigTitle": "配置机器人",
  "settings.robotConfigSubtitle": "输入机器人码后保存，将自动启用该渠道。",
  "settings.saveAndEnable": "保存并启用",
  "settings.deleteRobot": "删除配置",
  "settings.agentSwitch": "Agent 切换",
  "settings.agentSwitchSubtitle": "切换当前控制的 AI 助手。",
  "settings.currentlyUsing": "当前使用：{agent}",
  "settings.switchToCodex": "切换到 Codex",
  "settings.switchToDsh": "切换到 DeepSeek Harness",
  "settings.signOut": "退出登录",
  "settings.signOutTitle": "退出登录",
  "settings.signOutConfirm": "确定退出当前配对的电脑吗？",
  "settings.version": "版本",
  "settings.checkUpdate": "检查更新",
  "settings.noUpdate": "已是最新版本",
  "settings.about": "关于",
  "settings.session": "会话",
  "settings.backendMode": "AI 模式",
  "settings.backendModeSubtitle": "选择控制 Codex 或 DeepSeek Harness。",
  "settings.darkMode": "深色模式",
  "settings.lightMode": "白天模式",
  "settings.theme": "外观",
  "settings.server": "服务器",
  "settings.connected": "已连接",
  "settings.notConnected": "未连接",
  "settings.checkingUsage": "正在检查当前用量",
  "settings.usageUnavailable": "当前运行环境不可用",
  "settings.currentAddress": "当前地址",
  "settings.use": "使用",
  "settings.pairFirst": "请先在主界面配对设备，以选择中继服务器。",
  "settings.pushOnlyGeneric": "仅发送通用提醒。聊天内容始终保存在已配对的电脑上。",
  "settings.pushUnsupported": "推送通知在 iOS 和 Android 客户端可用。",
  "settings.robotIntro": "任务完成或需要操作时，自动推送到所选机器人群。点击「编辑」填写配置并保存，保存后会自动启用。",
  "settings.desktopRemoteControl": "桌面远程控制",
  "pro.title": "升级专业版",
  "pro.badge": "专业版",
  "pro.freePlan": "免费版",
  "pro.expiresAt": "到期时间 {date}",
  "pro.permanent": "永久",
  "pro.enterCode": "输入卡密激活专业版",
  "pro.codePlaceholder": "卡密",
  "pro.activate": "激活",
  "pro.activating": "激活中…",
  "pro.enterCodeHint": "请输入卡密",
  "pro.activated": "激活成功，专业版已开启",
  "pro.activateFailed": "激活失败",
  "pro.benefitRemote": "随时随地远程控制电脑上的 AI",
  "pro.benefitBots": "企业微信 / 飞书 / 钉钉 / Telegram 任务通知",
  "pro.benefitDevices": "解锁更多电脑绑定数量",
  "pro.iapNotice": "苹果内购通道即将上线，当前可输入卡密激活",
  "pro.remoteGateTitle": "远程控制是专业版功能",
  "pro.remoteGateMessage": "开通专业版后，可随时随地通过远程中继连接电脑上的 AI。",
  "pro.botGateTitle": "机器人通知是专业版功能",
  "pro.botGateMessage": "开通专业版后，任务完成时可通过企业微信、飞书、钉钉、Telegram 接收通知。",
  "pro.deviceGateTitle": "已达到电脑绑定上限",
  "pro.deviceGateMessage": "免费版最多绑定 1 台电脑，升级专业版后可绑定更多电脑。",
  "pro.statusCardHint": "点击查看并管理专业版",
  "pro.buyCard": "购买卡密",
  "pro.buyCardSoon": "购买通道即将上线，敬请期待。你也可以通过其他渠道获取卡密后点击「激活卡密」。",
  "pro.activateCard": "激活卡密",
  "pro.activateIntro": "输入卡密激活专业版",
  "pro.renewalHint": "已激活过的卡密不能重复使用，续费请使用新卡密；有效期会自动叠加到当前到期时间之后。",
  "pro.alreadyProTitle": "你已是专业版",
  "pro.alreadyProMessage": "专业版已激活，到期时间 {date}",
  "pro.heroTitle": "解锁全部能力",
  "pro.heroSubtitle": "升级专业版后，随时随地控制电脑上的 AI，不错过任何任务进度。",
  "pro.statusFreeHint": "当前为免费版，升级后解锁全部功能",
  "pro.downgradedTitle": "需要升级专业版",
  "pro.downgradedNotice": "专业版已过期，已自动切换到免费版功能：远程控制和机器人通知已关闭。请升级专业版后继续使用。",
  "pro.pairFirstHint": "请先配对电脑后再激活卡密",
};

const en: StringMap = {
  "common.current": "Current",
  "common.cancel": "Cancel",
  "common.save": "Save",
  "common.close": "Close",
  "common.offline": "Offline",
  "common.checking": "Checking",
  "common.connected": "Connected",
  "common.refresh": "Refresh",
  "common.archived": "Archived",
  "common.settings": "Settings",
  "common.newChat": "New Chat",
  "common.delete": "Delete",
  "common.edit": "Edit",
  "common.enable": "Enable",
  "common.disable": "Disable",
  "common.loading": "Loading",
  "common.back": "Back",
  "common.ok": "OK",
  "backendPicker.title": "Choose the AI to control",
  "backendPicker.subtitle": "After choosing, the app will load that AI's chat files.",
  "backendPicker.closeLabel": "Close",
  "backendPicker.codexDescription": "Reads Codex session files on your computer and controls it via shortcuts (the existing computer connection flow).",
  "backendPicker.dshDescription": "Reads DeepSeek Harness session files on your computer, connects through the tunnel, and reuses all chat and notification features.",
  "backendPicker.currentMode": "Current mode: {backend}",
  "banner.connectedTo": "Connected · {name}",
  "banner.checking": "Checking · {name}",
  "banner.offline": "Offline · {name}",
  "banner.connectingToComputer": "Connecting to your computer",
  "banner.reconnectingToComputer": "Reconnecting to your computer",
  "banner.waitingForComputer": "Waiting for {name}",
  "banner.connectToComputer": "Connect to your computer",
  "banner.notPairedYet": "No computer paired yet",
  "banner.pairThisPhone": "Pair this phone",
  "banner.pairIntro": "Open the server panel on your computer, scan the QR code with this phone, then approve it on the panel.",
  "banner.step1Title": "Start the relay server",
  "banner.step1Body": "Make sure DeepSeek Remote is running on your computer (skip if it is already running):",
  "banner.step2Title": "Open the server panel",
  "banner.step2Body": "Open the panel URL shown at startup (http://computer-ip:8787) in a browser. The QR code is shown there. Phone and computer must be on the same Wi-Fi.",
  "banner.step3Title": "Scan and approve",
  "banner.step3Body": "Scan the QR code on the panel with this app, then tap “Approve” on the panel.",
  "banner.scanPairQr": "Scan pair QR code",
  "banner.openPanel": "Open server panel",
  "banner.refresh": "Refresh status",
  "timeline.empty": "Send a message to start a new conversation.",
  "timeline.expandFull": "Expand full text ({count} chars)",
  "timeline.loadingEarlier": "Loading earlier messages…",
  "drawer.closeMenu": "Close menu",
  "drawer.newChat": "New Chat",
  "drawer.openSettings": "Open Settings",
  "drawer.showConversations": "Show conversation list",
  "drawer.hideConversations": "Hide conversation list",
  "drawer.openConversations": "Open conversation list",
  "drawer.openSearch": "Open conversation search",
  "drawer.pinned": "Pinned",
  "drawer.connectedComputer": "Computer Connection",
  "drawer.phoneWork": "Phone Work",
  "drawer.archiveThread": "Archive",
  "drawer.archiveThreadConfirmTitle": "Archive conversation?",
  "drawer.archiveThreadConfirmBody": "Conversation \"{title}\" will be removed from this workspace.",
  "drawer.renameThread": "Rename conversation",
  "drawer.renameThreadPlaceholder": "Conversation title",
  "drawer.renameThreadSubtitle": "Choose a clear title for this conversation.",
  "drawer.pinThread": "Pin conversation",
  "drawer.unpinThread": "Unpin conversation",
  "drawer.threadActions": "Conversation actions",
  "drawer.cancelRename": "Cancel rename",
  "drawer.saveName": "Save name",
  "drawer.noMatchingConversations": "No matching conversations",
  "drawer.noChatsInWorkspace": "No chats in this workspace",
  "drawer.chooseDirectory": "Choose working directory",
  "drawer.creatingNewChat": "New Chat",
  "drawer.refreshList": "Refresh conversation list",
  "drawer.closeSheet": "Close",
  "drawer.showMore": "Show more",
  "drawer.projects": "Projects",
  "drawer.parentFolder": "Parent folder",
  "drawer.loadingFolders": "Loading folders…",
  "drawer.noFolders": "No folders here",
  "drawer.createHere": "Create here",
  "drawer.openFolder": "Open folder",
  "composer.send": "Send",
  "composer.sendLabel": "Send message",
  "composer.clearInput": "Clear input",
  "composer.inputPlaceholder": "Type a message",
  "composer.addMenu": "Open add menu",
  "composer.stopThinking": "Stop thinking",
  "composer.thinking": "Thinking",
  "composer.newChat": "New Chat",
  "composer.attachments": "Attachments",
  "composer.skills": "Skills",
  "composer.sendRunning": "Send current input",
  "composer.needServer": "Connect to the DeepSeek Remote server first",
  "composer.planPlaceholder": "Ask Codex to make a plan, try $skills or @files.",
  "composer.placeholder": "Ask Codex anything, try $skills or @files.",
  "composer.planModeOn": "Plan mode is on",
  "composer.planModeOff": "Turn off plan mode",
  "composer.planMode": "Plan mode",
  "composer.stop": "Stop",
  "composer.addContext": "Add context",
  "composer.addImage": "Add image from gallery",
  "composer.image": "Image",
  "composer.openingGallery": "Opening gallery",
  "composer.chooseImage": "Choose from gallery",
  "chat.modelPickerTitle": "Choose model",
  "chat.newChatTitle": "New Chat",
  "chat.collaborationMode": "Collaboration mode",
  "chat.backendPickerRequest": "Choose the AI to control",
  "chat.switchAi": "Switch AI",
  "chat.copy": "Copy",
  "chat.copied": "Copied",
  "chat.rewind": "Rewind",
  "settings.title": "Settings",
  "settings.account": "Account",
  "settings.language": "Language",
  "settings.languageLabel": "Language",
  "settings.languageSubtitle": "Choose the app display language.",
  "settings.zhHans": "简体中文",
  "settings.english": "English",
  "settings.connectedComputerSection": "Connected Computer",
  "settings.remoteControl": "Remote Control",
  "settings.remoteControlSubtitle": "Connect to your computer through a public tunnel (relay must be configured on the computer).",
  "settings.wifiControl": "Local Wi-Fi Control",
  "settings.wifiControlSubtitle": "Connect to your computer only on the same Wi-Fi.",
  "settings.autoFocusDesktop": "Auto-focus desktop",
  "settings.autoFocusDesktopSubtitle": "Bring the window to the front when operating from the phone",
  "settings.usageLimit": "Usage Limit",
  "settings.usageLimitSubtitle": "Set a monthly usage cap; auto replies pause when it is exceeded.",
  "settings.notifications": "Notifications",
  "settings.notificationsSubtitle": "Get push alerts when a turn completes or action is needed.",
  "settings.roundComplete": "Turn complete",
  "settings.roundCompleteSubtitle": "Push when the AI finishes answering.",
  "settings.needAction": "Action needed",
  "settings.needActionSubtitle": "Push when approval or input is needed.",
  "settings.pushNotification": "Push notifications",
  "settings.pushNotificationSubtitle": "Receive notifications via phone push.",
  "settings.robotNotifications": "Bot notifications",
  "settings.robotNotificationsSubtitle": "Configure Feishu, WeCom, DingTalk or Telegram to receive notifications.",
  "settings.telegram": "Telegram",
  "settings.wecom": "WeCom",
  "settings.feishu": "Feishu",
  "settings.dingtalk": "DingTalk",
  "settings.editRobot": "Edit",
  "settings.robotCodePlaceholder": "Enter the bot code",
  "settings.robotConfigTitle": "Configure bot",
  "settings.robotConfigSubtitle": "Save after entering the bot code; the channel will be enabled automatically.",
  "settings.saveAndEnable": "Save & Enable",
  "settings.deleteRobot": "Delete configuration",
  "settings.agentSwitch": "Agent Switch",
  "settings.agentSwitchSubtitle": "Switch the AI assistant currently being controlled.",
  "settings.currentlyUsing": "Currently using: {agent}",
  "settings.switchToCodex": "Switch to Codex",
  "settings.switchToDsh": "Switch to DeepSeek Harness",
  "settings.signOut": "Sign Out",
  "settings.signOutTitle": "Sign Out",
  "settings.signOutConfirm": "Sign out from the currently paired computer?",
  "settings.version": "Version",
  "settings.checkUpdate": "Check for updates",
  "settings.noUpdate": "Up to date",
  "settings.about": "About",
  "settings.session": "Session",
  "settings.backendMode": "AI Mode",
  "settings.backendModeSubtitle": "Choose to control Codex or DeepSeek Harness.",
  "settings.darkMode": "Dark mode",
  "settings.lightMode": "Light mode",
  "settings.theme": "Appearance",
  "settings.server": "Server",
  "settings.connected": "Connected",
  "settings.notConnected": "Not connected",
  "settings.checkingUsage": "Checking current usage",
  "settings.usageUnavailable": "Current runtime unavailable",
  "settings.currentAddress": "Current address",
  "settings.use": "Use",
  "settings.pairFirst": "Pair a device on the main screen first to choose a relay server.",
  "settings.pushOnlyGeneric": "Only generic reminders are sent. Chat content always stays on the paired computer.",
  "settings.pushUnsupported": "Push notifications are available on iOS and Android.",
  "settings.robotIntro": "When a task completes or action is needed, notifications are pushed to the selected bot group. Tap “Edit” to fill in the config and save; it will be enabled automatically.",
  "settings.desktopRemoteControl": "Desktop Remote Control",
  "pro.title": "Upgrade to Pro",
  "pro.badge": "Pro",
  "pro.freePlan": "Free",
  "pro.expiresAt": "Expires {date}",
  "pro.permanent": "Lifetime",
  "pro.enterCode": "Enter a license code to activate Pro",
  "pro.codePlaceholder": "License code",
  "pro.activate": "Activate",
  "pro.activating": "Activating…",
  "pro.enterCodeHint": "Enter the license code",
  "pro.activated": "Activated. Pro is now enabled.",
  "pro.activateFailed": "Activation failed",
  "pro.benefitRemote": "Remote control your computer's AI from anywhere",
  "pro.benefitBots": "Task notifications via WeCom, Feishu, DingTalk & Telegram",
  "pro.benefitDevices": "Unlock more paired computer slots",
  "pro.iapNotice": "Apple In-App Purchase is coming soon. You can activate with a license code now.",
  "pro.remoteGateTitle": "Remote control is a Pro feature",
  "pro.remoteGateMessage": "With Pro, connect to your computer's AI from anywhere through the relay.",
  "pro.botGateTitle": "Bot notifications are a Pro feature",
  "pro.botGateMessage": "With Pro, get task notifications via WeCom, Feishu, DingTalk & Telegram.",
  "pro.deviceGateTitle": "Paired computer limit reached",
  "pro.deviceGateMessage": "Free plan supports 1 paired computer. Upgrade Pro for more.",
  "pro.statusCardHint": "Tap to view and manage Pro",
  "pro.buyCard": "Buy License Code",
  "pro.buyCardSoon": "The purchase channel is coming soon. You can also get a license code elsewhere and tap “Activate License Code”.",
  "pro.activateCard": "Activate License Code",
  "pro.activateIntro": "Enter a license code to activate Pro",
  "pro.renewalHint": "Used codes cannot be reused. Renewals require a new code; the new validity is stacked on top of your current expiry.",
  "pro.alreadyProTitle": "You are already Pro",
  "pro.alreadyProMessage": "Pro is active, expires {date}",
  "pro.heroTitle": "Unlock everything",
  "pro.heroSubtitle": "With Pro, control the AI on your computer from anywhere and never miss a task update.",
  "pro.statusFreeHint": "You are on the free plan. Upgrade to unlock all features",
  "pro.downgradedTitle": "Upgrade to Pro required",
  "pro.downgradedNotice": "Your Pro plan has expired and the app switched to the free plan: remote control and bot notifications are disabled. Upgrade Pro to continue using them.",
  "pro.pairFirstHint": "Pair a computer before activating a license code",
};

export const strings: Record<"zh-Hans" | "en", StringMap> = {
  "zh-Hans": zh,
  en,
};
