import json,sys
def inl(a):
    o=''
    for x in a or []:
        t=x.get('type')
        if t=='text': o+=x.get('text','')
        elif t in('codeVoice',): o+='`'+x.get('code','')+'`'
        elif 'inlineContent' in x: o+=inl(x['inlineContent'])
        elif t=='reference': o+=x.get('identifier','').split('/')[-1]
        else: o+=x.get('text','') or x.get('code','')
    return o
def blk(b,out,d=0):
    t=b.get('type')
    if t=='heading': out.append('#'*b.get('level',2)+' '+b['text'])
    elif t=='paragraph': out.append(inl(b['inlineContent']))
    elif t in('unorderedList','orderedList'):
        for i in b['items']:
            for c in i['content']:
                s=[];blk(c,s,d+1);out.append('- '+' '.join(s))
    elif t=='table':
        for r in b['rows']:
            out.append(' | '.join(' '.join(sum([[inl(c['inlineContent'])] if c.get('type')=='paragraph' else [] for c in cell],[])) for cell in r))
    elif t=='aside':
        for c in b['content']: blk(c,out,d)
    elif t=='tabNavigator':
        for tb in b['tabs']:
            out.append('[tab '+tb['title']+']')
            for c in tb['content']: blk(c,out,d)
    elif t=='row':
        for col in b['columns']:
            for c in col['content']: blk(c,out,d)
    elif t=='codeListing': out.append('```'+'\n'.join(b['code']))
d=json.load(open(sys.argv[1]))
out=[]
for s in d.get('primaryContentSections',[]):
    for c in s.get('content',[]): blk(c,out)
for l in d.get('metadata',{}).get('title','')and[d['metadata']['title']]:out.insert(0,'TITLE '+l)
print('\n'.join(out))
