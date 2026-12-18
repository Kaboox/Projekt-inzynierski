"""Wyczerpująca analiza przepływu tokenów modelu BPMN (przestrzeń stanów).
Użycie: python3 check.py plik.bpmn [...]   /  --json wynik.json
Semantyka: XOR - każda gałąź możliwa, AND - rozdzielenie/synchronizacja, aktywność z wieloma wejściami = XOR merge,
podproces kończy się, gdy nie ma w nim tokenów, błąd przerywa podproces i wychodzi zdarzeniem brzegowym,
komunikat i timer mogą nadejść w dowolnej chwili."""
import sys,json,xml.etree.ElementTree as T
B='{http://www.omg.org/spec/BPMN/20100524/MODEL}'
FN={'startEvent','endEvent','intermediateCatchEvent','intermediateThrowEvent','boundaryEvent','task','userTask','serviceTask','manualTask','sendTask','receiveTask','scriptTask','businessRuleTask','callActivity','subProcess','exclusiveGateway','parallelGateway','eventBasedGateway'}
tg=lambda x:x.tag.split('}')[1]
LIMIT=20000;CAP=3
def load(f):
    r=T.parse(f).getroot();N={};F={}
    def walk(c,par):
        for x in c:
            k=tg(x)
            if k=='sequenceFlow':F[x.get('id')]=(x.get('sourceRef'),x.get('targetRef'))
            elif k in FN:
                defs={tg(d):d for d in x if tg(d).endswith('EventDefinition')}
                N[x.get('id')]=dict(t=k,name=(x.get('name') or x.get('id')).replace('\n',' '),par=par,defs={a:(d.get('errorRef')) for a,d in defs.items()},att=x.get('attachedToRef'),inn=[],out=[])
                if k=='subProcess':walk(x,x.get('id'))
    for p in r.iter(B+'process'):walk(p,None)
    for i,(s,t) in F.items():N[s]['out'].append(i);N[t]['inn'].append(i)
    return N,F
def analyse(f):
    N,F=load(f);P=[];name=lambda i:N[i]['name']
    for i,n in N.items():
        if not n['out'] and n['t']!='endEvent':P.append(('wiszące zakończenie',name(i)))
        if not n['inn'] and n['t'] not in('startEvent','boundaryEvent'):P.append(('element bez wejścia',name(i)))
        if n['t']=='endEvent' and 'errorEventDefinition' in n['defs']:
            b=[b for b in N.values() if b['att']==n['par'] and 'errorEventDefinition' in b['defs'] and b['defs']['errorEventDefinition'] in(None,n['defs']['errorEventDefinition'])]
            if not b:P.append(('nieobsłużony błąd',name(i)))
    starts=[i for i,n in N.items() if n['t']=='startEvent' and n['par'] is None]
    blank=[i for i in starts if not N[i]['defs']]
    if len(blank)>1:P.append(('kilka pustych startów',f'{len(blank)} niezależne starty na poziomie procesu'))
    def inside(s,q):
        while q is not None:
            if q==s:return True
            q=N[q]['par']
        return False
    loc=lambda t:F[t][1] if t in F else t
    def scope(t): # token: id przepływu albo 'in:'+podproces
        return N[t[3:]]['par'] if t.startswith('in:') else N[F[t][0]]['par']
    seen_nodes=set();unsafe=set();stats=dict(states=0,edges=0);dead=set();trapped=False
    def fire(m,rem,add):
        m=dict(m)
        for x in rem:
            m[x]-=1
            if not m[x]:del m[x]
        for x in add:
            m[x]=m.get(x,0)+1
            if m[x]>1:unsafe.add(loc(x) if not x.startswith('in:') else x[3:])
        return frozenset(m.items())
    def enter(sp):
        o=[]
        for i,n in N.items():
            if n['par']==sp and n['t']=='startEvent':seen_nodes.add(i);o+=n['out']
        return o
    def succ(fm):
        m=dict(fm);R=[]
        for tok in m:
            if tok.startswith('in:'):
                sp=tok[3:]
                if not any(x!=tok and inside(sp,scope(x)) for x in m):R.append(fire(m,[tok],N[sp]['out']))
                continue
            i=F[tok][1];n=N[i];k=n['t']
            if k=='parallelGateway':
                if all(m.get(x) for x in n['inn']):
                    seen_nodes.add(i);R.append(fire(m,n['inn'],n['out']))
                continue
            seen_nodes.add(i)
            if k in('exclusiveGateway','eventBasedGateway'):R+=[fire(m,[tok],[o]) for o in n['out']]
            elif k=='subProcess':R.append(fire(m,[tok],['in:'+i]+enter(i)))
            elif k=='endEvent':
                if 'errorEventDefinition' in n['defs'] and n['par']:
                    sp=n['par'];b=[x for x,v in N.items() if v['att']==sp and 'errorEventDefinition' in v['defs'] and v['defs']['errorEventDefinition'] in(None,n['defs']['errorEventDefinition'])]
                    rem=[x for x,c in m.items() if x=='in:'+sp or inside(sp,scope(x)) for _ in range(c)]
                    if b:seen_nodes.add(b[0]);R.append(fire(m,rem,N[b[0]]['out']))
                    else:R.append('ERR')
                else:R.append(fire(m,[tok],[]))
            else:
                R.append(fire(m,[tok],n['out']))
                for b,v in N.items():
                    if v['att']==i:seen_nodes.add(b);R.append(fire(m,[tok],v['out']))
        return R
    inits=[]
    if len(blank)>=1:
        a=[]
        for i in blank:seen_nodes.add(i);a+=N[i]['out']
        inits.append(fire({},[],a))
    for i in starts:
        if i not in blank:seen_nodes.add(i);inits.append(fire({},[],N[i]['out']))
    G={};q=list(inits);trunc=False;ERR=set()
    while q:
        s=q.pop()
        if s in G:continue
        if len(G)>LIMIT:trunc=True;break
        if any(c>CAP for _,c in s):G[s]=[];trunc=True;continue
        r=succ(s);G[s]=[x for x in r if x!='ERR']
        if 'ERR' in r and not G[s]:ERR.add(s)
        stats['edges']+=len(G[s]);q+=G[s]
    final=frozenset()
    for s,r in G.items():
        if not r and s!=final and s not in ERR and not any(c>CAP for _,c in s):dead|={loc(x) if not x.startswith('in:') else x[3:] for x,_ in s}
    back={}
    for s,r in G.items():
        for t in r:back.setdefault(t,[]).append(s)
    ok={final};q=[final]
    while q:
        for p in back.get(q.pop(),[]):
            if p not in ok:ok.add(p);q.append(p)
    for i in dead:P.append(('zakleszczenie',name(i)))
    for i in sorted(unsafe):P.append(('zwielokrotnienie tokenu',name(i)))
    for i in N:
        if i not in seen_nodes:P.append(('element martwy',name(i)))
    nt=len([s for s in G if s not in ok])
    if nt and not trunc and not ERR:P.append(('brak możliwości zakończenia',f'{nt} stanów'))
    return dict(file=f,nodes=len(N),flows=len(F),states=len(G),trans=stats['edges'],truncated=trunc,finishes=final in G,problems=P)
if __name__=='__main__':
    a=sys.argv[1:];js=None
    if a[0]=='--json':js=a[1];a=a[2:]
    R=[analyse(f) for f in a]
    for r in R:
        print(f"{r['file']}: węzły {r['nodes']}, przepływy {r['flows']}, stany {r['states']}{'+ (nieograniczone)' if r['truncated'] else ''}, przejścia {r['trans']}, koniec osiągalny: {r['finishes']}, problemy: {len(r['problems'])}")
        for p in r['problems']:print('   -',*p,sep=' | ')
    if js:json.dump(R,open(js,'w'),ensure_ascii=False,indent=1)
