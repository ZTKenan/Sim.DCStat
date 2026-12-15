'use strict';
/**
 * 运行配置：默认值 → server/config.json（若存在）→ 环境变量逐层覆盖。
 *
 * 站点部署成什么形态都只靠这份配置，代码里不再写死端口 / 路径 / 上游地址：
 *   · 本机采集：默认配置即可，数据落在 server/data/dc-data.json
 *   · 上游只读 demo：{ "demo": true, "dataFile": "server/data/sample.json" }，
 *     或者用 DC_DEMO=1 临时起一个只读实例
 *
 * 采样默认按小时（作者答复：先只采总积分、先按小时）。个人曲线最多保留
 * curveKeepDays 天（默认 30），与快照的 400 天留档分开计算。
 *
 * 同源上线时 basePath 设成挂载前缀（例如 "/stats"），反向代理把 /stats/ 整段
 * 转给本服务；页面用相对路径请求，挂在根上时留空即可。
 *
 * 字段与默认值见 DEFAULTS；server/config.example.json 是可直接复制的一份示例。
 */

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;

const DEFAULTS = {
    host: '127.0.0.1',
    port: 40111,
    basePath: '',
    topN: 20,
    siteDir: path.resolve(ROOT, '..', 'site'),
    dataFile: path.join(ROOT, 'data', 'dc-data.json'),
    logFile: path.join(ROOT, 'data', 'server.log'),
    upstream: 'https://cdn.wfsim.app/stats/contributors.json',
    engineUrl: 'https://wfsim.app/release.json',
    engineReleasesUrl: 'https://api.github.com/repos/superexboom/simfleet/releases?per_page=40',
    sampleMs: 60 * 60 * 1000,
    curveKeepDays: 30,
    enginePollMs: 5 * 60 * 1000,
    allowOrigins: ['https://wfsim.app', 'https://www.wfsim.app'],
    demo: false
};

function readConfigFile(file) {
    if (!file || !fs.existsSync(file)) return {};
    try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('配置根节点必须是对象');
        return raw;
    } catch (e) {
        throw new Error('读取配置文件 ' + file + ' 失败：' + e.message);
    }
}

function num(value, fallback) {
    const n = Number(value);
    return isFinite(n) ? n : fallback;
}

function loadConfig(env = process.env, argv = []) {
    const file = env.DC_CONFIG ? path.resolve(env.DC_CONFIG) : path.join(ROOT, 'config.json');
    const fromFile = readConfigFile(file);
    const pick = (...names) => {
        for (const name of names) {
            if (env[name] != null && env[name] !== '') return env[name];
        }
        return undefined;
    };
    const root = path.resolve(ROOT, '..');

    const demo = pick('DC_DEMO') === '1' || fromFile.demo === true;
    const dataFile = path.resolve(pick('DC_DATA') || fromFile.dataFile || DEFAULTS.dataFile);
    const siteDir = path.resolve(pick('DC_SITE') || fromFile.siteDir || DEFAULTS.siteDir);
    const allowOrigins = Array.isArray(fromFile.allowOrigins)
        ? fromFile.allowOrigins.map(String)
        : DEFAULTS.allowOrigins;

    const cfg = {
        host: pick('DC_HOST') || fromFile.host || DEFAULTS.host,
        port: num(pick('DC_PORT') || fromFile.port, DEFAULTS.port),
        basePath: String(pick('DC_BASE_PATH') || fromFile.basePath || DEFAULTS.basePath || '').trim(),
        topN: Math.max(1, Math.min(200, num(pick('DC_TOP_N') || fromFile.topN, DEFAULTS.topN))),
        siteDir,
        dataFile,
        logFile: path.resolve(fromFile.logFile || path.join(root, 'server', 'data', 'server.log')),
        upstream: pick('DC_UPSTREAM') || fromFile.upstream || DEFAULTS.upstream,
        engineUrl: pick('DC_ENGINE_URL') || fromFile.engineUrl || DEFAULTS.engineUrl,
        engineReleasesUrl: fromFile.engineReleasesUrl || DEFAULTS.engineReleasesUrl,
        sampleMs: Math.max(60e3, num(pick('DC_SAMPLE_MS') || fromFile.sampleMs, DEFAULTS.sampleMs)),
        curveKeepDays: Math.max(1, num(pick('DC_CURVE_KEEP_DAYS') || fromFile.curveKeepDays, DEFAULTS.curveKeepDays)),
        enginePollMs: Math.max(60e3, num(pick('DC_ENGINE_POLL_MS') || fromFile.enginePollMs, DEFAULTS.enginePollMs)),
        allowOrigins: allowOrigins.filter(o => o && o !== '*'),
        demo
    };
    return cfg;
}

module.exports = { loadConfig, DEFAULTS, ROOT };
