'use strict';
// 脚本版对齐网页版：去掉默认查看蓝字，砍掉绕缓存菜单，抓取间隔下限改成 10 分钟。
module.exports = function (api) {
    const replace = api.replace;
    const transform = api.transform;

    replace(
        "            // 绕缓存\n            '<div class=\"' + PANEL_ID + '-mi\" data-mi=\"bust\" style=\"padding:4px 8px;border-radius:4px;' +\n            'cursor:pointer;white-space:nowrap;user-select:none;\">绕缓存:关</div>' +\n",
        '',
        '删绕缓存菜单项'
    );
    transform(function (code) {
        const start = code.indexOf('        // ---- 菜单项：绕缓存 ----');
        const end = code.indexOf('        // ---- 菜单项：采样间隔 ----');
        if (start < 0 || end < 0 || end < start) throw new Error('绕缓存处理锚点异常');
        return code.slice(0, start) + code.slice(end);
    }, '删绕缓存点击处理');
    replace("菜单：图像平滑自定义调节 / 用户备注 / 绕缓存 / 采样间隔 / 导出",
        "菜单：图像平滑自定义调节 / 用户备注 / 采样间隔 / 导出", '菜单提示去掉绕缓存');

    replace(
        '        if (!(step >= 60e3)) step = 60e3;',
        '        if (!(step >= 600e3)) step = 600e3;   // 最短 10 分钟取一次，别把数据源打爆',
        '抓取间隔下限 10 分钟'
    );

    // 脚本版：默认查看蓝字（网页版早用 CSS 隐藏）
    transform(function (code) {
        const s = '                vline.style.display = \'\';';
        const n = code.split(s).length - 1;
        if (!n) return code;
        return code.split(s).join('                vline.style.display = \'none\';');
    }, '隐藏默认查看蓝字');

    replace('// @version      1.86', '// @version      1.87', 'userscript version 1.87');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.86',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.87',
        'userscript version note 1.87'
    );
};
