const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const M=require('../js/media-metadata.js');const fixture=n=>new Uint8Array(fs.readFileSync(path.join(__dirname,'fixtures',n)));
for(const [name,fn] of [['sample.jpg','jpeg'],['sample.png','png'],['sample.mp3','mp3']])test(fn+' removes supported metadata and is idempotent',()=>{const source=fixture(name),r=M[fn](source);assert(r.bytes.length<source.length);assert(r.removed.length);assert.deepEqual(M[fn](r.bytes).bytes,r.bytes);assert.throws(()=>M[fn](source.subarray(0,16)));assert.throws(()=>M[fn](new Uint8Array(25)));});
test('JPEG retains orientation while removing private text',()=>{const r=M.jpeg(fixture('sample.jpg'));assert(r.retained.includes('EXIF orientation'));assert(!Buffer.from(r.bytes).includes('Private test description'));assert(!Buffer.from(r.bytes).includes('Test photographer'));});
test('PNG removes text and leaves compressed image bytes unchanged',()=>{const source=fixture('sample.png'),r=M.png(source);const idat=b=>{let p=8,parts=[];while(p<b.length){const n=Buffer.from(b.buffer,b.byteOffset+p,4).readUInt32BE();if(Buffer.from(b.subarray(p+4,p+8)).toString()==='IDAT')parts.push(Buffer.from(b.subarray(p+8,p+8+n)));p+=12+n;}return Buffer.concat(parts);};assert.deepEqual(idat(r.bytes),idat(source));assert(!Buffer.from(r.bytes).includes('Private test comment'));});
test('MP3 output is an unmodified contiguous span of the source',()=>{const source=fixture('sample.mp3'),r=M.mp3(source);assert(Buffer.from(source).includes(Buffer.from(r.bytes)));assert(!Buffer.from(r.bytes).includes('Private test title'));});

const manifestId = Buffer.from('6332706100110010800000aa00389b71', 'hex');
function jpegSegment(marker, payload) {
  const header = Buffer.from([255, marker, 0, 0]);
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

test('JPEG drops every APP11 segment while preserving the rest of the image', () => {
  const source = fixture('sample.jpg');
  const tagged = Buffer.concat([source.subarray(0, 2), jpegSegment(235, manifestId),
    jpegSegment(235, Buffer.from('second manifest segment')), source.subarray(2)]);
  assert.deepEqual(M.jpeg(tagged).bytes, M.jpeg(source).bytes);
});

test('PNG removes private workflow chunks and credentials from either side of the image data', () => {
  const source = fixture('sample.png');
  const tagged = Buffer.concat([source.subarray(0, 33), M.chunk('caBX', manifestId),
    source.subarray(33, -12), M.chunk('aiMd', Buffer.from('arbitrary workflow')), source.subarray(-12)]);
  assert.deepEqual(M.png(tagged).bytes, M.png(source).bytes);
});

test('MP3 clears a leading ID3v2 GEOB frame carrying a manifest', () => {
  const source = fixture('sample.mp3');
  const payload = Buffer.concat([Buffer.from('\x00application/c2pa\x00\x00\x00'), manifestId]);
  const frame = Buffer.from('GEOB\x00\x00\x00\x00\x00\x00');
  frame.writeUInt32BE(payload.length, 4);
  const tag = Buffer.from([73,68,51,3,0,0,0,0,0,frame.length + payload.length]);
  const tagged = Buffer.concat([tag, frame, payload, source]);
  assert.deepEqual(Buffer.from(M.mp3(tagged).bytes), Buffer.from(M.mp3(source).bytes));
});

test('remaining manifest-store, BMFF credential and XMP IDs block download', () => {
  for (const id of [manifestId, Buffer.from('d8fec3d61b0e483c92975828877ec481', 'hex'),
    Buffer.from('be7acfcb97a942e89c71999491e3afac', 'hex')]) {
    assert.throws(() => M.checkProvenance(Buffer.concat([Buffer.from([0]), id])), /Download withheld/);
    assert.doesNotThrow(() => M.checkProvenance(id.subarray(0,-1)));
  }
});
