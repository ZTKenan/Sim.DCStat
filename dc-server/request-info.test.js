'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

function req(remoteAddress, headers) {
    return { socket: { remoteAddress }, headers: headers || {} };
}

// 直连：不带来访者就是本机
test('a direct loopback connection is local', () => {
    const { isLocal, clientIp, requestIsSecure } = require('./request-info');
    const r = req('127.0.0.1');
    assert.equal(clientIp(r), '127.0.0.1');
    assert.equal(isLocal(r), true);
    assert.equal(requestIsSecure(r), true);
});

test('an IPv4-mapped loopback address still counts as local', () => {
    const { isLocal, clientIp } = require('./request-info');
    const r = req('::ffff:127.0.0.1');
    assert.equal(clientIp(r), '127.0.0.1');
    assert.equal(isLocal(r), true);
});

// 核心修正：非回环直连伪造转发头，拿不到本机身份，也伪造不出 https
test('a remote peer cannot spoof x-real-ip or x-forwarded-proto', () => {
    const { isLocal, clientIp, requestIsSecure } = require('./request-info');
    const r = req('203.0.113.9', { 'x-real-ip': '127.0.0.1', 'x-forwarded-proto': 'https', 'x-forwarded-for': '127.0.0.1' });
    assert.equal(clientIp(r), '203.0.113.9');
    assert.equal(isLocal(r), false);
    assert.equal(requestIsSecure(r), false);
});

// 经 nginx（回环）转发：以转发头里的真实访客为准
test('a loopback proxy forwards the real visitor', () => {
    const { isLocal, clientIp, requestIsSecure } = require('./request-info');
    const remote = req('127.0.0.1', { 'x-real-ip': '203.0.113.9', 'x-forwarded-proto': 'https' });
    assert.equal(clientIp(remote), '203.0.113.9');
    assert.equal(isLocal(remote), false);
    assert.equal(requestIsSecure(remote), true);

    const owner = req('127.0.0.1', { 'x-real-ip': '127.0.0.1', 'x-forwarded-proto': 'https' });
    assert.equal(clientIp(owner), '127.0.0.1');
    assert.equal(isLocal(owner), true);
    assert.equal(requestIsSecure(owner), true);
});

test('x-forwarded-for uses the last hop appended by the trusted proxy', () => {
    const { isLocal, clientIp } = require('./request-info');
    const r = req('127.0.0.1', { 'x-forwarded-for': '127.0.0.1, 203.0.113.9' });
    assert.equal(clientIp(r), '203.0.113.9');
    assert.equal(isLocal(r), false);
});

test('plain http behind the proxy is not secure', () => {
    const { requestIsSecure } = require('./request-info');
    assert.equal(requestIsSecure(req('127.0.0.1', { 'x-real-ip': '203.0.113.9', 'x-forwarded-proto': 'http' })), false);
});

// 反代不在本机时用 DC_TRUSTED_PROXY 指定；未列出的地址即使带来访者头也不信
test('DC_TRUSTED_PROXY extends trust to a listed proxy address', () => {
    const mod = require.resolve('./request-info');
    delete require.cache[mod];
    const prev = process.env.DC_TRUSTED_PROXY;
    process.env.DC_TRUSTED_PROXY = '10.0.0.2';
    try {
        const { isLocal, clientIp, requestIsSecure } = require('./request-info');
        const viaProxy = req('10.0.0.2', { 'x-real-ip': '127.0.0.1', 'x-forwarded-proto': 'https' });
        assert.equal(clientIp(viaProxy), '127.0.0.1');
        assert.equal(isLocal(viaProxy), true);
        assert.equal(requestIsSecure(viaProxy), true);
        const unlisted = req('10.0.0.3', { 'x-real-ip': '127.0.0.1', 'x-forwarded-proto': 'https' });
        assert.equal(isLocal(unlisted), false);
        assert.equal(requestIsSecure(unlisted), false);
    } finally {
        if (prev == null) delete process.env.DC_TRUSTED_PROXY; else process.env.DC_TRUSTED_PROXY = prev;
        delete require.cache[mod];
    }
});
