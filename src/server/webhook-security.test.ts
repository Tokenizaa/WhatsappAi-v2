import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicIpAddress, validatePublicHttpUrl } from './webhook-security';

test('blocks loopback, private, link-local, and reserved IPv4 addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.1.1', '100.64.0.1', '224.0.0.1']) {
    assert.equal(isPublicIpAddress(ip), false, ip);
  }
});

test('allows public IPv4 addresses', () => {
  assert.equal(isPublicIpAddress('1.1.1.1'), true);
  assert.equal(isPublicIpAddress('8.8.8.8'), true);
});

test('blocks local and reserved IPv6 addresses', () => {
  for (const ip of ['::1', '::', 'fc00::1', 'fd12::1', 'fe80::1', 'ff02::1', '2001:db8::1', '::ffff:127.0.0.1']) {
    assert.equal(isPublicIpAddress(ip), false, ip);
  }
});

test('allows public IPv6 addresses', () => {
  assert.equal(isPublicIpAddress('2606:4700:4700::1111'), true);
});

test('rejects non-HTTP schemes and local webhook destinations', async () => {
  await assert.rejects(() => validatePublicHttpUrl('file:///etc/passwd'));
  await assert.rejects(() => validatePublicHttpUrl('http://localhost:3000/hook'));
  await assert.rejects(() => validatePublicHttpUrl('http://127.0.0.1/hook'));
  await assert.rejects(() => validatePublicHttpUrl('https://user:pass@example.com/hook'));
});
