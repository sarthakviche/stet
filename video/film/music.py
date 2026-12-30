"""The film's soundtrack, written in code: no samples, no generated audio. 100 BPM, so one beat is 0.6 s and every cut in film.html lands on one.
python music.py -> music.wav"""
import os, wave, numpy as np
SR=48000; B=.6; D=54.6; N=int((D+1)*SR); rng=np.random.default_rng(4); H=os.path.dirname(os.path.abspath(__file__))
f=lambda m:440*2**((m-69)/12); T=lambda d:np.arange(int(d*SR))/SR
bus={k:np.zeros((N,2)) for k in ('pluck','pad','bass','drum','fx')}
def put(b,t,x,g=1,pan=0):
    i=int(round(t*SR)); x=x[:max(0,N-i)]; bus[b][i:i+len(x)]+=np.stack([x*np.cos((pan+1)*np.pi/4),x*np.sin((pan+1)*np.pi/4)],1)*g*1.414
def band(x,lo,hi):  # smooth band pass
    X=np.fft.rfft(x); q=np.fft.rfftfreq(len(x),1/SR); return np.fft.irfft(X/np.sqrt(1+(q/hi)**6)*np.sqrt((q/lo)**6/(1+(q/lo)**6)) if lo else X/np.sqrt(1+(q/hi)**6),len(x))
def pluck(m,d=1.1,bright=1):
    t=T(d); x=0
    for det in (-.04,.05):
        for h in range(1,11):
            if f(m)*h<12000: x=x+np.sin(2*np.pi*f(m+det)*h*t+h)*h**-1.25*np.exp(-t*(3.2+h*2.6/bright))
    return x*np.minimum(t/.004,1)*np.minimum((d-t)/.05,1)
def pad(ms,d,cut=5):
    t=T(d+.8); L=0
    for j,m in enumerate(ms):
        for k,det in enumerate((-.07,0,.08)):
            for h in range(1,cut+1): L=L+np.sin(2*np.pi*f(m+det)*h*t+j*2.1+k*1.3)*h**-1.6*(1+.25*np.sin(2*np.pi*(.13+.05*k)*t+j))
    return L*np.minimum(t/.5,1)*np.clip((d+.8-t)/.8,0,1)/len(ms)
def bass(m,d):
    t=T(d); x=np.sin(2*np.pi*f(m)*t)+.35*np.sin(4*np.pi*f(m)*t)*np.exp(-t*5)+.12*np.sin(6*np.pi*f(m)*t)*np.exp(-t*9); return np.tanh(1.3*x)*np.minimum(t/.008,1)*np.clip((d-t)/.05,0,1)*np.exp(-t*.9)
def kick(): t=T(.34); return np.sin(2*np.pi*(47*t+95*(1-np.exp(-t*34))/34))*np.exp(-t*11)*np.minimum(t/.001,1)+.12*band(rng.standard_normal(len(t)),900,5000)*np.exp(-t*160)
def rim(): t=T(.16); return band(rng.standard_normal(len(t)),900,4200)*np.exp(-t*34)+.5*np.sin(2*np.pi*410*t)*np.exp(-t*60)
def hat(k=90): t=T(.12); return band(rng.standard_normal(len(t)),6500,14000)*np.exp(-t*k)
def tick(p=2400): t=T(.05); return np.sin(2*np.pi*p*t)*np.exp(-t*150)+.35*band(rng.standard_normal(len(t)),2500,8000)*np.exp(-t*190)
def draw(d=.34):  # a pen drawn across paper
    t=T(d); return band(rng.standard_normal(len(t)),1100,5200)*np.sin(np.pi*np.clip(t/d,0,1))**.7*(1+.4*np.sin(2*np.pi*31*t))
def rise(d): t=T(d); n=rng.standard_normal(len(t)); k=(t/d)[:]; return (band(n,300,1400)*(1-k)+band(n,1400,7000)*k)*k**2.2
def click(): x=np.zeros(int(.16*SR)); a=tick(2700); b=tick(3500); x[:len(a)]+=a; i=int(.085*SR); x[i:i+len(b)]+=.6*b; return x
def bell(m,d=1.3): t=T(d); return sum(g*np.sin(2*np.pi*f(m)*h*t)*np.exp(-t*k) for h,g,k in ((1,1,4),(2,.35,6),(3.01,.14,10)))*np.minimum(t/.003,1)

Am,F,C,G,Dm=([57,60,64,69,71],33),([53,57,60,64,69],29),([55,60,64,67,72],36),([55,59,62,67,71],31),([53,57,62,65,69],38)
# (first beat, beats, chord, how much is playing: 0 sparse, 1 groove, 2 thin, 3 full)
FORM=[(0,8,Am,0),(8,5,F,0)]+[(14+4*i,4,c,1) for i,c in enumerate([Am,F,C,G]*2)]+[(46,4,F,2),(50,4,Am,2),(54,4,Dm,2),(58,4,F,2),(62,5.5,G,2)]+[(68,4,C,3),(72,4,G,3),(76,4,Am,3),(80,4,F,3),(84,3,G,3)]
ORDER=[0,2,4,1,3,2,4,3]; kicks=[]
for b0,n,(ch,root),lv in FORM:
    put('pad',b0*B,pad(ch if lv else ch[:3],n*B,3 if lv in (0,2) else 6),[.10,.13,.17,.19][lv])
    for i in range(int(n*2)):
        t=(b0+i/2)*B; first=b0==0 and i<2
        if lv==0 and i%2 and i%8!=5: continue
        m=ch[ORDER[i%8]]+(12 if lv in (1,3) and i%8 in (2,6) else 0); put('pluck',t,pluck(m,bright=[.7,1.3,.8,1.8][lv]),[.16,.2,.17,.2][lv]*(1 if i%2==0 else .72)*(.6 if first else 1),.35*(-1)**i)
        if lv==3 and i%4==0: put('pluck',t,pluck(ch[(i//4*2+3)%5]+12,1.6,1.4),.13,-.1)
    for k in range(int(n)):
        t=(b0+k)*B
        if lv==0: put('drum',t,tick(1900 if k%2 else 1500),.05,.25)
        if lv==2:
            if k%2==0: put('drum',t,tick(1700),.045,-.25)
            if b0>=58: put('drum',t,rim(),.03+.012*(b0+k-58)); put('drum',t+B/2,hat(),.02+.006*(b0+k-58),.2)
        if lv in (1,3):
            hits=[0] if k%4!=2 else [0,.5]
            for h in hits:
                if k%4 in (0,2) or lv==3: put('drum',t+h*B,kick(),.62 if h==0 else .42); kicks.append(t+h*B)
            if k%2: put('drum',t,rim(),.21,.06)
            for s in range(4):
                if s%2==0 or lv==3 or (k%4==3 and s==3): put('drum',t+(s/4+(.02 if s%2 else 0))*B,hat(60 if s==2 else 110),[.05,.028,.085,.03][s],.18*(-1)**s)
    if lv in (1,3):
        for a,l,o in ([(0,1.4,0),(1.5,.45,0),(2,.9,0),(3,.45,12),(3.5,.45,7 if root!=31 else 5)] if n>=4 else [(0,.9,0),(1,.9,0),(2,.9,12)]): put('bass',(b0+a)*B,bass(root+o,l*B),.36 if lv==3 else .32)
    elif lv==2: put('bass',b0*B,bass(root+12 if root<34 else root,min(n,3)*B),.1)
# the last chord, on the logo
for i,m in enumerate([48,55,60,64,67,72,76]): put('pluck',87*B+i*.012,pluck(m,2.2,1.5),.2,(-1)**i*.3)
put('pad',87*B,pad([48,55,60,64],.9,5),.2); put('bass',87*B,bass(36,1.8),.36); put('drum',87*B,kick(),.62)

# small sounds that belong to the picture
def fx(t,x,g,pan=0): x=x/np.abs(x).max(); put('fx',t,x,g,pan)
for i in range(16): fx(.05+.8*i/15,tick(1700+rng.integers(0,500)),.035,.2*(-1)**i)
for i in range(7): fx(1.5+.45*i/6,tick(1700+rng.integers(0,500)),.035,.2*(-1)**i)
fx(2.45,rise(.55),.07); fx(6,draw(.4),.09); fx(7.4,rise(1.0),.10); fx(8.98,draw(.34),.13)
for i in range(6): fx(11.1+.15*i,bell(72+[0,2,4,7,9,12][i],.5),.035,-.5+.2*i)
fx(13.85,draw(.75),.05)
for t,m in ((15.6,57),(18.6,60),(19.8,62),(21,64),(22.2,65),(23.4,69)): fx(t,bell(m-12,.9),.13); fx(t,tick(900),.05)
fx(24.2,rise(.4),.07); fx(26.3,draw(.55),.10); fx(27,click(),.10)
for i in range(5): fx(29.9+.42*i,bell([76,72,69,64,57][i],.7),.06,.4-.2*i)
for i in range(6): fx(33.3+.16*i,tick(1800+rng.integers(0,500)),.045)
fx(34.8,click(),.10)
for i in range(32): fx(35.5+2.05*i/31,tick(2100 if i%3 else 1500),.028,.25*(-1)**i)
fx(40.2,click(),.13); fx(40.0,rise(.8),.10)
for t,m in ((41.4,72),(42.6,76),(43.8,79),(44.4,81),(45.6,84),(46.2,88)): fx(t,bell(m,1.4),.085,.1); 
for i in range(14): fx(47.45+1.0*(i/13)**1.5,tick(2300-60*i),.035)
fx(50.2,draw(.4),.12)
for i in range(8): fx(51.2+.07*i,tick(1500),.03,-.4+.1*i)
fx(52.18,draw(.3),.12)

duck=np.ones(N)  # the kick makes room for itself
for t in kicks: i=int(t*SR); w=T(.32); v=1-.5*np.exp(-w*11); duck[i:i+len(v)]=np.minimum(duck[i:i+len(v)],v[:max(0,N-i)])
def echo(x,d,fb,n=4):
    y=np.zeros_like(x); s=int(d*SR)
    for k in range(1,n+1): e=x[:-s*k]*fb**k; y[s*k:]+=e if k%2 else e[:,::-1]
    return y
def room(x,sec,lo,hi):
    n=int(sec*SR); L=len(x)+n; y=[]
    for c in (0,1): ir=band(rng.standard_normal(n),lo,hi)*np.exp(-np.arange(n)/SR*6.9/sec)*np.minimum(np.arange(n)/(.012*SR),1); ir/=np.sqrt((ir**2).sum()); y.append(np.fft.irfft(np.fft.rfft(x[:,c],L)*np.fft.rfft(ir,L),L)[:len(x)])
    return np.stack(y,1)
p=bus['pluck']+echo(bus['pluck'],B*.75,.36); wet=room(p*.5+bus['pad']*.35+bus['fx']*.5+bus['drum']*.06,1.7,250,6500)
mix=(p+bus['pad']+wet*.42)*duck[:,None]+bus['bass']*duck[:,None]**1.3+bus['drum']+bus['fx']
i=int(13*B*SR); j=int(14*B*SR); mix[i:j]*=np.linspace(1,.35,j-i)[:,None]  # a breath before the name
mix=np.stack([band(mix[:,c],28,17000) for c in (0,1)],1); mix=np.tanh(mix*1.35/np.percentile(np.abs(mix),99.9)*.8); n=int(D*SR); mix=mix[:n]; e=int(.9*SR); mix[-e:]*=np.linspace(1,0,e)[:,None]**1.6; mix*=.89/np.abs(mix).max()
with wave.open(os.path.join(H,'music.wav'),'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix*32767).astype('<i2').tobytes())
r=lambda a,b:20*np.log10(np.sqrt((mix[int(a*SR):int(b*SR)]**2).mean())); print('level by section, dB:',[round(float(r(a,b)),1) for a,b in ((0,8.4),(8.4,27.6),(27.6,40.8),(40.8,52.2),(52.2,54.6))],'jump at logo',round(float(r(8.4,9)-r(7.8,8.4)),1))
