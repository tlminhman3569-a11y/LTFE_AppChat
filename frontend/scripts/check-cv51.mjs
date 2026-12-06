import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import test from 'node:test'
import ts from 'typescript'
import { runInNewContext } from 'node:vm'

const base = new URL('../src/', import.meta.url)
const env = { VITE_CLOUDINARY_CLOUD_NAME: 'cv51-demo', VITE_CLOUDINARY_UPLOAD_PRESET: 'fixture-only' }
let calls = [], reply
function load(path, deps = {}) {
    const source = readFileSync(new URL(path, base), 'utf8').replaceAll('import.meta.env', 'testEnv')
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
    const module = { exports: {} }
    runInNewContext(js, { module, exports: module.exports, URL, File, FormData, TextEncoder, Error, SyntaxError,
        AbortController, setTimeout, clearTimeout,
        testEnv: env, fetch: async (...args) => { calls.push(args); return reply() },
        require: name => { assert.ok(Object.hasOwn(deps, name), `Unexpected dependency: ${name}`); return deps[name] } })
    return module.exports
}
const { maxMessageBytes } = load('types/message.ts')
const media = load('types/media.ts', { './message': { maxMessageBytes } })
const urls = load('utils/imageUrl.ts')
const keys = load('utils/conversationKey.ts')
const { fakeImageMessage } = load('fixtures/imageMessages.ts')
const { parseImageMessage, serializeImageMessage } = load('utils/imageMessage.ts', { '../types/media': media, './imageUrl': urls })
const { uploadImage } = load('services/uploadApi.ts', { './apiClient': load('services/apiClient.ts'), '../utils/imageUrl': urls, '../types/media': media })
const { getImagePermission, getImageMembershipPermission } = load('features/rooms/roomImagePermission.ts', { '../../utils/conversationKey': keys })
const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'cv51-fixtures')
const file = (name, type) => new File([readFileSync(join(fixtureDir, name))], name, { type })
const validUrl = 'https://res.cloudinary.com/cv51-demo/image/upload/v123/cv51/anh.png'
const prefix = 'APPCHAT_IMAGE_V1'
const sample = () => ({ ...fakeImageMessage, clientMessageId: '0123456789abcdef0123456789abcdef', image: { ...fakeImageMessage.image, url: validUrl, mimeType: 'image/png' } })
const raw = content => prefix + JSON.stringify(content)
const plain = value => JSON.parse(JSON.stringify(value))
const goodResponse = { secure_url: validUrl, public_id: 'cv51/anh', resource_type: 'image', format: 'png', bytes: 125, width: 8, height: 8 }
function setup(response = goodResponse) { calls = []; reply = () => Response.json(response) }
const room = { kind: 'room', name: 'CV51_P' }, people = { kind: 'people', name: room.name }
const key = keys.createConversationKey(room)
const state = (membership = 'member', flags = {}, auth = {}) => ({ auth: { authStatus: 'authenticated', sessionGeneration: 7, connectionStatus: 'connected', ...auth }, rooms: { byKey: { [key]: { room: { membership }, ...flags } } } })
const allowed = (s, leaving = null, conversation = room, generation = 7) => getImagePermission(s, conversation, generation, leaving).allowed

test('CV51-01: fixtures JPEG/PNG/WebP, empty and fake files', () => {
    const jpeg = readFileSync(join(fixtureDir, 'valid-jpeg.jpg')), png = readFileSync(join(fixtureDir, 'valid-png.png')), webp = readFileSync(join(fixtureDir, 'valid-webp.webp'))
    assert.equal(jpeg.subarray(0, 3).toString('hex'), 'ffd8ff'); assert.equal(jpeg.subarray(-2).toString('hex'), 'ffd9')
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a'); assert.equal(webp.toString('ascii', 0, 4), 'RIFF'); assert.equal(webp.toString('ascii', 8, 12), 'WEBP')
    for (const f of [jpeg,png,webp]) assert.ok(f.length > 0 && f.length < media.maxImageBytes)
    assert.equal(statSync(join(fixtureDir, 'empty.jpg')).size, 0)
    assert.notEqual(readFileSync(join(fixtureDir, 'fake-jpeg.jpg')).subarray(0, 3).toString('hex'), 'ffd8ff')
    assert.match(readFileSync(join(fixtureDir, 'not-image.txt'), 'utf8'), /not an image/)
})
test('CV51-02: actual shared constants', () => {
    assert.equal(media.maxImageBytes, 5242880); assert.equal(media.maxImageMessageBytes, 1900); assert.equal(maxMessageBytes, 1900)
    assert.equal(media.imageMessagePrefix, prefix); assert.deepEqual(plain(media.imageMimeTypes), ['image/jpeg','image/png','image/webp'])
})
test('CV51-03: actual serializer and parser preserve metadata, ID and Unicode', () => {
    const content = sample(); content.image.publicId = 'cv51/ảnh-😀'; const result = serializeImageMessage(content)
    assert.equal(result.status, 'success'); assert.ok(result.data.startsWith(prefix)); assert.ok(!/[^\x00-\x7f]/.test(result.data))
    assert.deepEqual(plain(parseImageMessage(result.data)), plain(content)); assert.equal(parseImageMessage('APPCHAT_RICH_V1{}'), null)
})
test('CV51-04: serializer at 1900 and 1901 bytes (including prefix)', () => {
    const content = sample(); const len = new TextEncoder().encode(serializeImageMessage(content).data).length
    content.image.publicId += 'x'.repeat(1900-len)
    const exact = serializeImageMessage(content); assert.equal(exact.status, 'success'); assert.equal(new TextEncoder().encode(exact.data).length, 1900)
    content.image.publicId += 'x'; assert.equal(serializeImageMessage(content).status, 'error')
})
test('CV51-05: parser rejects malformed schema, invalid IDs and metadata', () => {
    for (const changes of [{version:2},{type:'video'},{clientMessageId:'invalid'}]) assert.equal(parseImageMessage(raw({...sample(),...changes})),null)
    for (const changes of [{publicId:' '},{mimeType:'image/gif'},{bytes:0},{bytes:5242881},{width:0},{height:-1}]) {
        const s=sample(); Object.assign(s.image,changes); assert.equal(parseImageMessage(raw(s)),null); assert.equal(serializeImageMessage(s).status,'error')
    }
    assert.equal(parseImageMessage(prefix+'{bad}'),null); assert.equal(parseImageMessage(raw(fakeImageMessage)),null)
})
test('CV51-06: production URL guard and parser agree', () => {
    assert.equal(urls.isCloudinaryImageUrl(validUrl,env.VITE_CLOUDINARY_CLOUD_NAME),true)
    assert.equal(urls.isCloudinaryImageUrl('https://res.cloudinary.com:443/cv51-demo/image/upload/a.png',env.VITE_CLOUDINARY_CLOUD_NAME),true)
    for (const url of ['http://res.cloudinary.com/cv51-demo/image/upload/a.png','https://res.cloudinary.com:444/cv51-demo/image/upload/a.png','https://a@res.cloudinary.com/cv51-demo/image/upload/a.png','https://res.cloudinary.com.evil.test/cv51-demo/image/upload/a.png','https://res.cloudinary.com/other/image/upload/a.png','https://res.cloudinary.com/cv51-demo/video/upload/a.png','https://res.cloudinary.com/cv51-demo/image/upload/../../../other/image/upload/a.png','https://res.cloudinary.com/cv51-demo/image/upload/%2e%2e/%2e%2e/%2e%2e/other/image/upload/a.png','blob:preview','data:image/png;base64,AAAA','C:\\test.png']) {
        assert.equal(urls.isCloudinaryImageUrl(url,env.VITE_CLOUDINARY_CLOUD_NAME),false,url); const s=sample(); s.image.url=url; assert.equal(parseImageMessage(raw(s)),null,url)
    }
})
test('CV51-07: upload adapter accepts three allowed MIME types with mock Fetch', async () => {
    for (const [name,mime,format] of [['valid-jpeg.jpg','image/jpeg','jpg'],['valid-png.png','image/png','png'],['valid-webp.webp','image/webp','webp']]) {
        setup({...goodResponse,format}); const f=file(name,mime); const result=await uploadImage(f)
        assert.equal(result.status,'success'); assert.deepEqual(plain(result.data),{url:validUrl,publicId:'cv51/anh',mimeType:mime,bytes:125,width:8,height:8})
        assert.equal(calls.length,1); const [url,opts]=calls[0]; assert.equal(url,'https://api.cloudinary.com/v1_1/cv51-demo/image/upload'); assert.equal(opts.method,'POST'); assert.equal(opts.credentials,'omit'); assert.deepEqual([...opts.body.keys()],['file','upload_preset']); assert.equal(opts.body.get('file').size,f.size); assert.equal(opts.headers,undefined)
    }
})
test('CV51-08: size boundary, empty and unsupported file rejected before Fetch', async () => {
    setup(); for (const f of [file('empty.jpg','image/jpeg'),file('not-image.txt','text/plain'),new File([new Uint8Array(5242881)],'over.png',{type:'image/png'})]) {
        const r=await uploadImage(f); assert.equal(r.status,'error'); assert.equal(r.error.kind,'validation')
    }
    assert.equal(calls.length,0); const r=await uploadImage(new File([new Uint8Array(5242880)],'boundary.png',{type:'image/png'})); assert.equal(r.status,'success'); assert.equal(calls.length,1)
})
test('CV51-09: spoofed JPEG can reach Fetch; mock 400 does not imply real Cloudinary rejection', async () => {
    setup(); reply=()=>new Response('invalid image',{status:400}); const r=await uploadImage(file('fake-jpeg.jpg','image/jpeg')); assert.equal(calls.length,1); assert.equal(r.status,'error'); assert.equal(r.error.kind,'http')
})
test('CV51-10: malformed response and network errors fail without retry', async () => {
    for (const changes of [{secure_url:'https://example.com/x'},{public_id:''},{resource_type:'video'},{format:'gif'},{bytes:0},{bytes:5242881},{width:0},{height:-1}]) {
        setup({...goodResponse,...changes}); const r=await uploadImage(file('valid-png.png','image/png')); assert.equal(r.status,'error'); assert.equal(r.error.kind,'parse'); assert.equal(calls.length,1)
    }
    setup(); reply=()=>{throw new Error('mock offline')}; const r=await uploadImage(file('valid-png.png','image/png')); assert.equal(r.status,'error'); assert.equal(r.error.kind,'network'); assert.equal(calls.length,1)
})
test('CV51-11: missing configuration and pre-aborted upload never POST', async () => {
    setup(); const old=env.VITE_CLOUDINARY_UPLOAD_PRESET; try { env.VITE_CLOUDINARY_UPLOAD_PRESET=''; const r=await uploadImage(file('valid-png.png','image/png')); assert.equal(r.status,'error'); assert.equal(r.error.kind,'config') } finally {env.VITE_CLOUDINARY_UPLOAD_PRESET=old}
    const c=new AbortController(); c.abort(); const r=await uploadImage(file('valid-png.png','image/png'),c.signal); assert.equal(r.status,'error'); assert.equal(r.error.kind,'aborted'); assert.equal(calls.length,0)
})
test('CV51-12: real permission helper allows confirmed owner/member and blocks unknown/left/missing', () => {
    for(const m of ['owner','member']) assert.equal(allowed(state(m)),true)
    for(const m of ['unknown','left']) assert.equal(allowed(state(m)),false)
    const missing=state(); missing.rooms.byKey={}; assert.equal(allowed(missing),false); assert.equal(allowed(missing,null,people),true)
    assert.notEqual(key,keys.createConversationKey(people))
})
test('CV51-13: JOIN/OUT pending, unknown, rejected and membership conflict deny send', () => {
    for(const flag of ['joinUnconfirmed','leaveUncertain','leaveRejected','membershipConflict']) assert.equal(allowed(state('member',{[flag]:true})),false,flag)
    for(const status of ['pending','unknown','success']) assert.equal(allowed(state(),{status,message:'mock'}),false,status)
    assert.equal(allowed(state()),true); assert.equal(allowed(state('unknown',{membershipRevalidating:true})),false)
})
test('CV51-14: disconnect blocks send, but does not imply loss of membership', () => {
    for(const conversation of [room,people]) {
        const s=state('member',{}, {connectionStatus:'disconnected'}); assert.equal(allowed(s,null,conversation),false); assert.equal(getImageMembershipPermission(s,conversation,7,null).allowed,true)
        assert.equal(allowed(state(),null,conversation,6),false); assert.equal(allowed(state('member',{}, {authStatus:'anonymous'}),null,conversation),false)
    }
})
test('CV51-15: fixture plan has unique IDs, no fabricated actual results', () => {
    const cases=JSON.parse(readFileSync(join(fixtureDir,'room-rights-cases.json'),'utf8')); assert.equal(new Set(cases.map(x=>x.id)).size,cases.length)
    assert.ok(cases.length>=12); for(const c of cases) { assert.match(c.id,/^R\d{2}$/); assert.ok(c.note); assert.equal(Object.hasOwn(c,'actual'),false) }
})
test('CV51-16: CV55 upload rejects non-finite metadata (PR #66 regression)', async () => {
    for (const field of ['bytes', 'width', 'height']) {
        for (const token of ['1e400', '-1e400']) {
            setup();
            const body = JSON.stringify(goodResponse).replace(`"${field}":${goodResponse[field]}`, `"${field}":${token}`)
            assert.equal(Number.isFinite(JSON.parse(body)[field]), false, `Invalid regression fixture: ${field}=${token}`)
            reply = () => new Response(body, { headers: { 'content-type': 'application/json' } })
            const r = await uploadImage(file('valid-png.png', 'image/png'))
            assert.equal(r.status, 'error', `${field}=${token} must be rejected by upload adapter`)
            assert.equal(r.error.kind, 'parse')
            assert.equal(calls.length, 1, 'Invalid response must not trigger automatic retry')
        }
        const content = sample(); content.image[field] = Infinity
        assert.equal(serializeImageMessage(content).status, 'error', `Serializer must reject non-finite ${field}`)
    }
    setup(); const valid = await uploadImage(file('valid-png.png', 'image/png'))
    assert.equal(valid.status, 'success', 'Valid finite metadata must still be accepted')
    assert.equal(calls.length, 1)
})
test('CV51-17: CV55 fixture ID satisfies production serializer/parser (PR #66 regression)', () => {
    assert.match(fakeImageMessage.clientMessageId, /^[a-f0-9]{32}$/)
    const content = { ...fakeImageMessage, image: { ...fakeImageMessage.image, url: validUrl } }
    const serialized = serializeImageMessage(content)
    assert.equal(serialized.status, 'success')
    assert.deepEqual(plain(parseImageMessage(serialized.data)), plain(content))
})
