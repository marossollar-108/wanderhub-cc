import test from 'node:test';
import assert from 'node:assert/strict';
import { BARE_URL, bareHref, hrefFor } from './links.js';

test('URL a domény z chat odpovede sa otvoria', () => {
  const gh = 'https://github.com/marossollar-108/wanderhub-cc/releases/tag/android-latest';
  assert.equal(hrefFor(gh), gh);
  assert.equal(
    hrefFor('github.com/ImranR98/Obtainium/releases'),
    'https://github.com/ImranR98/Obtainium/releases',
  );
  assert.equal(hrefFor('wanderhub.sollarmed.sk'), 'https://wanderhub.sollarmed.sk');
  assert.equal(hrefFor('maros.wanderhub.tech'), 'https://maros.wanderhub.tech');
  // koncová bodka patrí vete, nie adrese
  assert.equal(hrefFor('https://x.com.'), 'https://x.com');
  assert.equal(hrefFor('example.com.'), 'https://example.com');
});

test('viacúrovňové ccTLD sa nechytia ako kratšia doména', () => {
  assert.equal(hrefFor('example.com.au'), null);
  assert.equal(hrefFor('example.co.uk'), null);
  const re = new RegExp(`(${BARE_URL})`, 'gi');
  assert.equal('example.com.au'.match(re), null);
  assert.equal('example.co.uk'.match(re), null);
  assert.equal('example.com.'.match(re)[0], 'example.com');
  assert.equal(
    'github.com/ImranR98/Obtainium/releases'.match(re)[0],
    'github.com/ImranR98/Obtainium/releases',
  );
});

test('súbory, verzie a veľké hostiteľské mená sa nelinkujú', () => {
  assert.equal(hrefFor('~/.bubblewrap/whcc-keystore.jks'), null);
  assert.equal(hrefFor('0.1.29'), null);
  assert.equal(hrefFor('WanderHUB CC.app'), null);
  assert.equal(hrefFor('CC.app'), null);
  assert.equal(bareHref('vpn.sterio.app'), 'https://vpn.sterio.app');
});
