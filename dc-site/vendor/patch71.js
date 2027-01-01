'use strict';
// 版本号递增到 1.81（本站历史取数失败后自动重试）。
module.exports = function (api) {
    const replace = api.replace;

    replace('// @version      1.80', '// @version      1.81', 'userscript version 1.81');
    replace(
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.80',
        '// 版本号只维护 @version，每次改动递增 0.01。当前 @version: 1.81',
        'userscript version note 1.81'
    );
};
