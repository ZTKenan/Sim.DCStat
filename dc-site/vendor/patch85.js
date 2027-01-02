'use strict';
// 独立版换默认查看用户后，菜单项立即刷新，不再要等页面重载。
module.exports = function (api) {
    const replace = api.replace;

    replace('// @version      1.94', '// @version      1.0.95', 'userscript version 1.0.95');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.94',
        '// 版本号只维护 @version，每次改动把最后一段加 1。当前 @version: 1.0.95',
        'userscript version note 1.0.95'
    );

    if (!api.standalone) return;

    replace("            function installDefaultViewer() {\n                var menu = document.getElementById(PANEL_ID + '-datamenu');\n                if (!menu || menu.querySelector('[data-mi=\"dcviewer\"]')) return;", "            function syncDefaultViewerMenu() {\n                var it = document.querySelector('#' + PANEL_ID + '-datamenu [data-mi=\"dcviewer\"]');\n                if (!it) return;\n                it.textContent = dcStandaloneViewerName ? '默认查看：' + dcStandaloneViewerName : '设置默认查看用户';\n                it.title = '选择默认查看用户；记录范围是全部公开具名用户';\n            }\n            function installDefaultViewer() {\n                var menu = document.getElementById(PANEL_ID + '-datamenu');\n                if (!menu) return;\n                if (menu.querySelector('[data-mi=\"dcviewer\"]')) { syncDefaultViewerMenu(); return; }", '独立版：菜单项存在时刷新默认查看用户文字');

    replace("                function choose(name) {\n                    dcStandaloneViewerName = name || '';", "                function choose(name) {\n                    dcStandaloneViewerName = name || '';\n                    syncDefaultViewerMenu();", '独立版：选人或清除后立即刷新菜单');
};
