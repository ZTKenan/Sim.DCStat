'use strict';
/** 请求来源判定。
 *  x-real-ip / x-forwarded-* 只有在请求来自本机回环、或 DC_TRUSTED_PROXY 列出的地址（nginx 等反代）时才采信；
 *  其它直连一律按 socket 地址算——伪造转发头既拿不到「本机」身份，也伪造不出 https。
 *  X-Forwarded-For 取最后一段（由可信反代追加的那一段），客户端自己塞的第一段不算。 */
const TRUSTED_PROXIES = new Set(
    String(process.env.DC_TRUSTED_PROXY || '').split(',').map(s => s.trim().replace(/^::ffff:/, '')).filter(Boolean)
);

function peerIp(req) {
    return String((req.socket && req.socket.remoteAddress) || '').replace(/^::ffff:/, '');
}

function peerTrusted(req) {
    const ip = peerIp(req);
    return ip === '127.0.0.1' || ip === '::1' || TRUSTED_PROXIES.has(ip);
}

function clientIp(req) {
    const h = req.headers || {};
    let forwarded = '';
    if (peerTrusted(req)) {
        forwarded = h['x-real-ip'] || String(h['x-forwarded-for'] || '').split(',').pop() || '';
    }
    const raw = forwarded || (req.socket && req.socket.remoteAddress) || '';
    return String(raw).trim().replace(/^::ffff:/, '');
}

function isLocal(req) {
    const ip = clientIp(req);
    return ip === '127.0.0.1' || ip === '::1' || ip === 'localhost';
}

function requestIsSecure(req) {
    if (req.socket && req.socket.encrypted === true) return true;
    if (isLocal(req)) return true;
    const proto = peerTrusted(req) ? String((req.headers || {})['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() : '';
    return proto === 'https';
}

module.exports = { clientIp, isLocal, requestIsSecure, peerTrusted };
