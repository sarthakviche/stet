"""Builds index.html from the real run in ledger.json and the wordmark outlines in word.json."""
import json, os, re, html
H=os.path.dirname(os.path.abspath(__file__)); rd=lambda n:json.load(open(os.path.join(H,n),encoding='utf8'))
L=rd('ledger.json'); w=rd('word.json'); x0,y0,W,HH=w['box']; bx,by,bw,bh=w['bar']
def short(s):
    s=re.sub(r'^Quoted (Hotel Marina|Alder Farm|City Baths) .*: (€[\d.,]+)$',r'Quoted \1 \2',s)
    s=re.sub(r'^Noted on (.*?): Wants (delivery by \w+) .*',r'Noted \1: \2',s); s=re.sub(r'^Emailed (.*?): .*',r'Emailed \1 its invoice',s)
    s=re.sub(r' from Nordwerk GmbH','',s); s=re.sub(r'^Paid Nordwerk GmbH a (€[\d.]+) deposit.*',r'Paid a \1 deposit',s); s=re.sub(r'^No need to reorder.*','No need to reorder gate valves',s)
    return s.replace('Set the cost of ','Cost of ').replace('Set the price of ','Price of ')
A=[dict(a,short=short(a['sentence']),back=a['how']!='stands') for a in L['actions']]
word=lambda cls='':f'<svg class="word {cls}" viewBox="{x0} {y0} {W} {HH}" role="img" aria-label="stet"><path d="{w["path"]}"/><rect x="{bx}" y="{by}" width="{bw}" height="{bh}"/></svg>'
e=html.escape
back=sum(a['back'] for a in A)
def slot(name,title,about,size,alt):
    """A picture from images/ when there is one, otherwise a marked place for it."""
    for x in ('mp4','webp','jpg','png'):
        if os.path.exists(os.path.join(H,'images',f'{name}.{x}')):
            return f'<video src="images/{name}.mp4" poster="images/poster.jpg" playsinline controls preload="metadata" aria-label="{alt}"></video>' if x=='mp4' else f'<img class="pic" src="images/{name}.{x}" alt="{alt}">'
    return f'<div class="slot"><b><span>{title}</span></b><span>{about}</span><span>{size}, images/{name}</span></div>'
hero=next((f'<img class="back" src="images/hero.{x}" alt="">' for x in ('webp','jpg','png') if os.path.exists(os.path.join(H,'images',f'hero.{x}'))),'<div class="back"></div>')
WHO=['Pricing','Stock','Billing','Accounts']; k=0; cols=''
for w_ in WHO:
    li=''
    for a in A:
        if a['agent']==w_: li+=f'<li class="{"x" if a["back"] else "o"}" style="--k:{k}"><span>{e(a["short"])}</span></li>'; k+=1
    cols+=f'<div><h3>{w_}</h3><ul>{li}</ul></div>'
AG=[('Intake','€1.25','Reads the price list and writes down what each thing costs.','The page itself, word for word: “€ 1.250”.'),
    ('Pricing','€1.75','Adds 40% to the cost and sets the price.','The cost Intake wrote down.'),
    ('Stock','€2.50','Orders two more pumps, because five are wanted and three are on the shelf.','The same cost, from Intake.'),
    ('Billing','€546.00','Quotes the hotel, sends the invoice and pays the supplier’s deposit.','The price that Pricing set.'),
    ('Accounts','Sent','Emails the hotel its invoice.','The total that Billing worked out.')]
def count(n):
    m=[a for a in A if a['agent']==n]; b=sum(a['back'] for a in m)
    return f'{len(m)} of {len(A)} actions, {b} on the wrong number' if m else f'Reads everything first. The other four take the {len(A)} actions.'
agents=''.join(f'<article class="agent" data-icon="{n}" data-value="{v}" data-count="{count(n)}"{" data-on" if not i else ""}><h3>{n}</h3><p>{d}</p><p><b>Rests on. </b>{r}</p></article>' for i,(n,v,d,r) in enumerate(AG))
bars=''.join(f'<i data-a="{WHO.index(a["agent"])+1}" class="{"x" if a["back"] else ""}"></i>' for a in A)
jump=''.join(f'<button>{n}</button>' for n,*_ in AG)
js=lambda n:open(os.path.join(H,n),encoding='utf8').read()
t=js('template.html')
for k_,v in {'@WORD@':word(),'@HERO@':hero,'@FILM@':slot('film','Film','The 55 second product film, once it is rendered','1600 × 900','The Stet film'),
    '@PIC1@':slot('people','Picture 1','People in a small office, staring at an invoice that can’t be right','880 × 1100','Someone at a laptop with a hand to their forehead, reading something that is not right'),
    '@PIC2@':slot('calm','Picture 2','One person checking a page calmly, pen in hand','880 × 1100','One person checking a page with a pen in hand'),
    '@COLS@':cols,'@AGENTS@':agents,'@BARS@':bars,'@JUMP@':jump,'@BACK@':str(back),'@STAND@':str(len(A)-back),'@ALL@':str(len(A)),'@CMP@':str(L['compared']),'@PIPE@':js('pipeline.js'),'@PAGE@':js('page.js')}.items(): t=t.replace(k_,v)
import base64, shutil
b64=lambda p:base64.b64encode(open(os.path.join(H,p),'rb').read()).decode()
LIVE='https://stet-undo.vercel.app'
# index.html: a preview that opens from disk, everything but the pictures packed in
p=re.sub(r'url\((\.\./fonts/[^)]+)\)',lambda m:f'url(data:font/woff2;base64,{b64(m[1])})',t).replace('href="../logo/favicon.svg"','href="data:image/svg+xml;base64,'+b64('../logo/favicon.svg')+'"').replace('@APP@',LIVE+'/app')
open(os.path.join(H,'index.html'),'w',encoding='utf8',newline='\n').write(p)
# site/: what goes live at /. No inline script, because the site's content security policy forbids it. Fonts come from the app
S=os.path.join(H,'site'); D=os.path.join(S,'landing'); shutil.rmtree(S,ignore_errors=True); os.makedirs(D)
scripts=re.findall(r'<script>(.*?)</script>',t,re.S); assert len(scripts)==2
open(os.path.join(D,'landing.js'),'w',encoding='utf8',newline='\n').write('\n'.join(scripts))
q=re.sub(r'<script>.*</script>','<script src="/landing/landing.js"></script>',t,flags=re.S).replace('../fonts/','/fonts/').replace('../logo/favicon.svg','/landing/favicon.svg').replace('@APP@','/app').replace('"images/','"/landing/')
q=q.replace('<link rel="icon"',f'<meta property="og:title" content="Stet: the undo layer for finance agents"><meta property="og:description" content="When an AI agent gets a number wrong and others build on it, Stet undoes that and keeps the rest."><meta property="og:image" content="{LIVE}/landing/poster.jpg"><meta property="og:url" content="{LIVE}/"><meta name="twitter:card" content="summary_large_image"><link rel="icon"',1)
q=re.sub(r'<div class="slot">.*?</div>','',q)  # a place still waiting for its picture is not shown to the public
for f in {m for m in re.findall(r'"/landing/([\w.]+\.(?:webp|jpg|png|mp4))"',q)}|{'poster.jpg'}:
    if os.path.exists(os.path.join(H,'images',f)): shutil.copy(os.path.join(H,'images',f),D)
shutil.copy(os.path.join(H,'../logo/favicon.svg'),D)
open(os.path.join(S,'index.html'),'w',encoding='utf8',newline='\n').write(q)
