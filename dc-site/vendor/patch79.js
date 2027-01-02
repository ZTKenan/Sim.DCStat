'use strict';
// 独立版（油猴）跑在 wfsim.app 上，相对路径 /api/engine-events 会打到 wfsim.app 自己的 API（404）；
// 改成向本站取（本站 sendJson 已带 Access-Control-Allow-Origin: *）。网站版仍是同源相对路径。
module.exports = function (api) {
    var replace = api.replace;
    if (api.standalone) {
        replace(
            "fetch('/api/engine-events', { cache: 'no-store' })",
            "fetch(DC_SITE_BASE + '/api/engine-events', { cache: 'no-store' })",
            '独立版引擎事件走本站接口'
        );
    }
    replace('// @version      1.88', '// @version      1.89', 'userscript version 1.89');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.88',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.89',
        'userscript version note 1.89'
    );
};
