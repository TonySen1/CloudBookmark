import { defineConfig } from "wxt";
export default defineConfig({
  manifest: {
    name: "CloudBookmark",
    version: "0.6.1",
    description: "浏览、搜索和管理私有书签库，手动收藏与网页划线批注",
    permissions: [
      "activeTab",
      "storage",
      "contextMenus",
      "alarms",
      "sidePanel",
      "scripting",
    ],
    optional_permissions: ["tabs"],
    omnibox: { keyword: "cb" },
    commands: {
      _execute_action: { suggested_key: { default: "Alt+Shift+B" } },
      collect: {
        suggested_key: { default: "Alt+Shift+S" },
        description: "打开当前页收藏表单",
      },
      "open-sidepanel": {
        suggested_key: { default: "Alt+Shift+P" },
        description: "打开书签与批注侧栏",
      },
    },
    options_ui: { page: "options.html", open_in_tab: true },
    host_permissions: ["http://127.0.0.1/*"],
    optional_host_permissions: ["https://*/*", "http://localhost/*"],
    icons: {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png",
    },
    action: {
      default_title: "保存到 CloudBookmark",
      default_icon: {
        16: "icon/16.png",
        32: "icon/32.png",
        48: "icon/48.png",
        128: "icon/128.png",
      },
    },
  },
});
