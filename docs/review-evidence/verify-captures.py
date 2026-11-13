import ctypes,ctypes.util,struct,json,hashlib,pathlib
p=pathlib.Path('/tmp/group-rescue-review');lib=ctypes.CDLL(ctypes.util.find_library('lz4'));fn=lib.LZ4_decompress_safe
fn.argtypes=[ctypes.c_char_p,ctypes.c_void_p,ctypes.c_int,ctypes.c_int];fn.restype=ctypes.c_int
results=[];states={}
for f in sorted(p.glob('firefox147-*.jsonlz4')):
    raw=f.read_bytes();assert raw[:8]==b'mozLz40\0'
    n=struct.unpack('<I',raw[8:12])[0];assert 0<n<10_000_000
    out=ctypes.create_string_buffer(n);actual=fn(raw[12:],out,len(raw)-12,n);assert actual==n
    state=json.loads(out.raw);states[f.stem]=state;comp=f.with_suffix('.decoded.json')
    matched=state==json.loads(comp.read_text()) if comp.exists() else None
    assert matched is not False
    results.append({'file':f.name,'sha256':hashlib.sha256(raw).hexdigest(),'compressedBytes':len(raw),'expandedBytes':n,'matchedFirefoxDecoder':matched,'version':state['version'],'windowCount':len(state['windows']),'closedWindowCount':len(state.get('_closedWindows',[]))})
final=states['firefox147-closed-window-after-interaction'];closed=final['_closedWindows'][0]
g=closed['closedGroups'][0];urls=[t['state']['entries'][t['state'].get('index',len(t['state']['entries']))-1]['url'] for t in g['tabs']]
assert [u.rsplit('/',1)[1] for u in urls]==['a','b','a','retry']
live=closed['groups'][0];matched=[t for t in closed['tabs'] if t.get('groupId')==live['id']]
assert len(matched)==1 and 'state' in live['tabs'][0]
assert any(t['id']==live['id'] for t in final['savedGroups'])
output={'decoder':'system liblz4 LZ4_decompress_safe via Python ctypes','captures':results,'closedGroupUrls':urls,'closedWindowGroupDirectTabCount':len(matched),'crossCollectionCopyObserved':True,'allAssertionsPassed':True}
(p/'decoder-results.json').write_text(json.dumps(output,indent=2));print(json.dumps(output,indent=2))
