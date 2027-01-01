'use strict';
// 站点访问会带语言前缀（如 https://wfsim.app/zh/contributors）：
// 1) @match 同时匹配带语言前缀的贡献者页；
// 2) 版本号递增到 1.80。
module.exports = function (api) {
    const replace = api.replace;

    replace(
        '// @match        https://wfsim.app/contributors',
        '// @match        https://wfsim.app/contributors\n// @match        https://wfsim.app/*/contributors',
        '语言前缀也匹配贡献者页'
    );

    replace(
        '// @version      1.79',
        '// @version      1.80',
        'userscript version 1.80'
    );
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.79',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.80',
        'userscript version note 1.80'
    );
};
