// 吸い出し本体(画面に依存しない部分)
// ---------- EDC ----------
static uint32_t etab[256];
static void edcInit(void){ for(uint32_t i=0;i<256;i++){uint32_t c=i;for(int k=0;k<8;k++)c=(c>>1)^((c&1)?0xD8018001u:0);etab[i]=c;} }
static uint32_t edc(const uint8_t*b,int n){uint32_t c=0;while(n--)c=(c>>8)^etab[(c^*b++)&255];return c;}
static uint32_t u32(const uint8_t*b){return b[0]|b[1]<<8|b[2]<<16|(uint32_t)b[3]<<24;}
static int bcd(int x){return (x>>4)*10+(x&15);}
static int isSync(const uint8_t*s){ static const uint8_t y[12]={0,255,255,255,255,255,255,255,255,255,255,0}; return !memcmp(s,y,12); }
static int dataOK(const uint8_t*s,int lba){
    if(!isSync(s)) return 0;
    if((bcd(s[12])*60+bcd(s[13]))*75+bcd(s[14])-150!=lba) return 0;
    if(s[15]==2){ if(s[18]&0x20){uint32_t e=u32(s+2348);return e==0||e==edc(s+16,2332);} return u32(s+2072)==edc(s+16,2056); }
    if(s[15]==1) return u32(s+2064)==edc(s,2064);
    return 1;
}

// ---------- ドライブ ----------
static int scsi(HANDLE h,const uint8_t*cdb,int len,void*buf,DWORD n,DWORD tmo){
    struct { SCSI_PASS_THROUGH_DIRECT s; ULONG pad; UCHAR sense[32]; } p; DWORD r;
    ZeroMemory(&p,sizeof p); p.s.Length=sizeof(p.s); p.s.CdbLength=len; p.s.SenseInfoLength=sizeof p.sense;
    p.s.DataIn=n?SCSI_IOCTL_DATA_IN:SCSI_IOCTL_DATA_UNSPECIFIED; p.s.DataTransferLength=n; p.s.TimeOutValue=tmo; p.s.DataBuffer=n?buf:NULL;
    p.s.SenseInfoOffset=(ULONG)((char*)p.sense-(char*)&p); memcpy(p.s.Cdb,cdb,len);
    if(!DeviceIoControl(h,IOCTL_SCSI_PASS_THROUGH_DIRECT,&p,sizeof p,&p,sizeof p,&r,NULL)) return 0;
    return p.s.ScsiStatus==0;
}
static int readCD(Disc*d,int lba,int cnt,int audio,uint8_t*buf){
    if(d->sim){
        if(lba+cnt>d->simEnd) return 0;
        // テスト用の読み取りエラー: 300は2回失敗して成功、520は常に失敗
        static int tries; for(int i=lba;i<lba+cnt;i++){ if(i==520) return 0; if(i==300&&tries<2){tries++;return 0;} }
        fseek(d->sim,(long)lba*RAW,SEEK_SET); return fread(buf,RAW,cnt,d->sim)==(size_t)cnt;
    }
    uint8_t c[12]={0xBE,audio?0x04:0x00,lba>>24,lba>>16,lba>>8,lba,cnt>>16,cnt>>8,cnt,0xF8,0,0};
    if(scsi(d->h,c,12,buf,cnt*RAW,30)) return 1;
    c[1]=0;                      // 種類を指定しない読み方でもう一度
    return audio?scsi(d->h,c,12,buf,cnt*RAW,30):0;
}
static void setSpeed(Disc*d,int kbs){ if(d->sim)return; uint8_t c[12]={0xBB,0,kbs>>8,kbs,0xFF,0xFF}; scsi(d->h,c,12,NULL,0,10); }
static int openDisc(Disc*d){
    ZeroMemory(d,sizeof *d); d->h=INVALID_HANDLE_VALUE;
    if(simPath[0]){
        d->sim=_wfopen(simPath,L"rb"); if(!d->sim) return 0;
        fseek(d->sim,0,SEEK_END); d->leadout=d->simEnd=ftell(d->sim)/RAW; d->n=2;
        d->t[0]=(Track){1,0,0}; d->t[1]=(Track){2,1,simT2}; return 1;
    }
    d->h=CreateFileW(drivePath,GENERIC_READ|GENERIC_WRITE,FILE_SHARE_READ|FILE_SHARE_WRITE,NULL,OPEN_EXISTING,0,NULL);
    if(d->h==INVALID_HANDLE_VALUE) return -1;
    uint8_t tur[6]={0}; int ready=0; for(int i=0;i<20&&!cancelFlag;i++){ if((ready=scsi(d->h,tur,6,NULL,0,10))) break; Sleep(500); }
    if(!ready) return 0;
    static __attribute__((aligned(4096))) uint8_t b[804]; ZeroMemory(b,sizeof b);
    uint8_t c[10]={0x43,0,0,0,0,0,1,sizeof b>>8,sizeof b&255,0};
    if(!scsi(d->h,c,10,b,sizeof b,20)) return 0;
    int len=(b[0]<<8|b[1])+2;
    for(int p=4;p+8<=len&&p+8<=(int)sizeof b;p+=8){
        int lba=b[p+4]<<24|b[p+5]<<16|b[p+6]<<8|b[p+7];
        if(b[p+2]==0xAA) d->leadout=lba; else if(d->n<99) d->t[d->n++]=(Track){b[p+2],!(b[p+1]&4),lba};
    }
    return d->n>0&&d->leadout>0;
}
static void closeDisc(Disc*d){ if(d->sim)fclose(d->sim); if(d->h!=INVALID_HANDLE_VALUE)CloseHandle(d->h); }

// ---------- 吸い出し ----------
static void status(const wchar_t*f,...){ wchar_t s[256]; va_list a; va_start(a,f); _vsnwprintf(s,255,f,a); s[255]=0; va_end(a); SetWindowTextW(wStat,s); }
static int finish(int icon,const wchar_t*t,const wchar_t*x){ resIcon=icon; lstrcpynW(resTitle,t,128); lstrcpynW(resText,x,1024); return 0; }

// SYSTEM.CNF から SLPS_012.34 のようなIDを取る
static void discId(Disc*d,char*id){
    static __attribute__((aligned(4096))) uint8_t s[RAW]; strcpy(id,"PS1DISC");
    if(!readCD(d,16,1,0,s)) return; int o=s[15]==1?16:24;
    unsigned vol=(unsigned)mz_crc32(MZ_CRC32_INIT,s+o,2048)&0xffff; sprintf(id,"PS1DISC_%04X",vol);
    uint32_t root=u32(s+o+158),lba=0; 
    for(int k=0;k<4&&!lba;k++){ if(!readCD(d,root+k,1,0,s)) return;
        for(int p=0;p<2048-33&&s[o+p];p+=s[o+p]) if(s[o+p+32]>=10&&!memcmp(s+o+p+33,"SYSTEM.CNF",10)) lba=u32(s+o+p+2); }
    if(!lba||!readCD(d,lba,1,0,s)) return; s[o+2047]=0;
    char*q=strstr((char*)s+o,"cdrom:"); if(!q) return; q+=6; while(*q=='\\'||*q=='/')q++;
    int n=0; char t[32]; while(n<30&&q[n]&&q[n]!=';'&&(unsigned char)q[n]>32){ char ch=q[n]; t[n++]=((ch>='A'&&ch<='Z')||(ch>='0'&&ch<='9')||ch=='_'||ch=='.')?ch:(ch>='a'&&ch<='z')?ch-32:'_'; }
    t[n]=0; if(!n) return;
    // 名前に「.EXE」が入るとエミュレーターがディスクと認識しないため、点は使わない。
    // SLPS_012.34 -> SLPS_01234 / PSX.EXE のような共通の名前 -> PSX_EXE_1A2B(セーブが混ざらないように)
    if(n==11&&t[4]=='_'&&t[8]=='.'){ memmove(t+8,t+9,3); strcpy(id,t); }
    else { for(char*k=t;*k;k++) if(*k=='.') *k='_'; sprintf(id,"%s_%04X",t,vol); }
}
typedef struct { Disc*d; int pos,end,dataEnd; int bad,firstBad,retried,audioBad,fatal,stopped; uint8_t*buf; int have,off; DWORD t0; int mode; } Src;
static int trackAudio(Disc*d,int lba,int*end){ int a=d->t[0].audio; *end=d->leadout; for(int i=0;i<d->n;i++){ if(d->t[i].start<=lba)a=d->t[i].audio; else {*end=d->t[i].start;break;} } return a; }
static int fill(Src*s){
    int te, audio=trackAudio(s->d,s->pos,&te), n=te-s->pos; if(n>CHUNK)n=CHUNK;
    if(!audio){ int gap=(te<s->d->leadout)?te-150:te; if(s->pos<gap&&s->pos+n>gap) n=gap-s->pos; }
    int inGap=!audio&&te<s->d->leadout&&s->pos>=te-150;    // データ直後の無音区間
    int got=readCD(s->d,s->pos,n,audio||inGap,s->buf);
    for(int i=0;i<n;i++){
        uint8_t*p=s->buf+i*RAW; int lba=s->pos+i; if(cancelFlag) return 0;
        int ok=got&&(audio||inGap||dataOK(p,lba)); if(ok) continue;
        // 1枚ずつ、速度を落として読み直す
        static __attribute__((aligned(4096))) uint8_t one[RAW]; int any=0; setSpeed(s->d,706);
        int tries=inGap?2:16;
        for(int k=0;k<tries&&!ok&&!cancelFlag;k++){
            if(k>=4&&!s->d->sim){ // 頭を動かしてから読むと通ることがある
                static __attribute__((aligned(4096))) uint8_t tmp[RAW]; readCD(s->d,lba>3000?lba-3000:lba+3000,1,0,tmp); }
            if(readCD(s->d,lba,1,audio||inGap,one)){ any=1; memcpy(p,one,RAW); ok=audio||inGap||dataOK(p,lba); }
            status(L"読みにくい箇所を読み直しています… (%d回目)",k+1);
        }
        if(got||any){ if(ok) s->retried+=got||!inGap; } 
        if(!ok){
            if(!any&&!got) ZeroMemory(p,RAW);
            if(!inGap){ if(audio) s->audioBad++; else { if(!s->bad) s->firstBad=lba; s->bad++; } }
            if(s->bad>2000){ s->fatal=1; return 0; }
        }
        setSpeed(s->d,0xFFFF);
    }
    s->pos+=n; s->have=n*RAW; s->off=0;
    DWORD el=GetTickCount()-s->t0; int pc=(int)((int64_t)s->pos*1000/s->end);
    PostMessageW(wBar,PBM_SETPOS,pc,0);
    if(el>3000&&pc>0){ int left=(int)((double)el/s->pos*(s->end-s->pos)/1000); status(L"吸い出し中… %d%%  残り 約%d分%02d秒",pc/10,left/60,left%60); }
    else status(L"吸い出し中… %d%%",pc/10);
    return 1;
}
static size_t zread(void*o,void*b,size_t n){
    Src*s=o; size_t got=0;
    while(got<n){ if(s->off>=s->have){ if(s->pos>=s->end) break; if(!fill(s)){ s->stopped=1; return 0; } }
        size_t k=s->have-s->off; if(k>n-got)k=n-got; memcpy((char*)b+got,s->buf+s->off,k); s->off+=k; got+=k; }
    return got;
}
// ---------- zip(cueとbinの2つだけを書く) ----------
static FILE*zf; typedef struct { char name[64]; uint32_t crc,csize,size,ofs; } Ent;
static void w16(uint8_t*b,int v){b[0]=v;b[1]=v>>8;} static void w32(uint8_t*b,uint32_t v){w16(b,v&65535);w16(b+2,v>>16);}
static mz_bool putOut(const void*b,int n,void*u){ ((Ent*)u)->csize+=n; return fwrite(b,1,n,zf)==(size_t)n; }
static int zipAdd(Ent*e,const char*name,size_t(*rd)(void*,void*,size_t),void*u){
    static tdefl_compressor c; static uint8_t b[65536]; uint8_t h[30]={0}; size_t n;
    ZeroMemory(e,sizeof *e); strcpy(e->name,name); e->ofs=(uint32_t)_ftelli64(zf); e->crc=MZ_CRC32_INIT;
    w32(h,0x04034b50); w16(h+4,20); w16(h+8,8); w16(h+12,0x21); w16(h+26,(int)strlen(name));
    if(fwrite(h,1,30,zf)!=30||fwrite(name,1,strlen(name),zf)!=strlen(name)) return 0;
    if(tdefl_init(&c,putOut,e,tdefl_create_comp_flags_from_zip_params(3,-15,MZ_DEFAULT_STRATEGY))!=TDEFL_STATUS_OKAY) return 0;
    while((n=rd(u,b,sizeof b))>0){ e->crc=(uint32_t)mz_crc32(e->crc,b,n); e->size+=(uint32_t)n; if(tdefl_compress_buffer(&c,b,n,TDEFL_NO_FLUSH)!=TDEFL_STATUS_OKAY) return 0; }
    if(tdefl_compress_buffer(&c,NULL,0,TDEFL_FINISH)!=TDEFL_STATUS_DONE) return 0;
    w32(h+14,e->crc); w32(h+18,e->csize); w32(h+22,e->size);
    return !_fseeki64(zf,e->ofs+14,SEEK_SET)&&fwrite(h+14,1,12,zf)==12&&!_fseeki64(zf,0,SEEK_END);
}
static int zipEnd(Ent*e,int n){
    uint32_t st=(uint32_t)_ftelli64(zf); 
    for(int i=0;i<n;i++){ uint8_t h[46]={0}; int l=(int)strlen(e[i].name); w32(h,0x02014b50); w16(h+4,20); w16(h+6,20); w16(h+10,8); w16(h+14,0x21); w32(h+16,e[i].crc); w32(h+20,e[i].csize); w32(h+24,e[i].size); w16(h+28,l); w32(h+42,e[i].ofs);
        if(fwrite(h,1,46,zf)!=46||fwrite(e[i].name,1,l,zf)!=(size_t)l) return 0; }
    uint32_t en=(uint32_t)_ftelli64(zf); uint8_t h[22]={0}; w32(h,0x06054b50); w16(h+8,n); w16(h+10,n); w32(h+12,en-st); w32(h+16,st); return fwrite(h,1,22,zf)==22;
}
typedef struct { const char*p; size_t n; } Mem;
static size_t memRead(void*u,void*b,size_t n){ Mem*m=u; if(n>m->n)n=m->n; memcpy(b,m->p,n); m->p+=n; m->n-=n; return n; }

static int dump(void){
    Disc d; wchar_t m[1024]; status(L"ディスクを確認しています…");
    int r=openDisc(&d);
    if(r<0) return finish(MB_ICONERROR,L"ドライブを開けません",L"ほかのソフトがCDドライブを使っていないか確認してください。\n閉じてもだめなときは、このアプリを右クリックして「管理者として実行」を試してください。");
    if(!r){ closeDisc(&d); return finish(MB_ICONERROR,L"ディスクを読めません",L"ディスクが入っているか、向きが合っているか確認してください。\n入れた直後なら、少し待ってからもう一度押してください。"); }
    uint8_t*buf=VirtualAlloc(NULL,CHUNK*RAW+4096,MEM_COMMIT|MEM_RESERVE,PAGE_READWRITE);
    int ok=0; for(int i=0;i<5&&!ok;i++) ok=!d.t[0].audio&&readCD(&d,16,1,0,buf);
    int o=buf[15]==1?16:24;
    if(!ok||!isSync(buf)||memcmp(buf+o+1,"CD001",5)||memcmp(buf+o+8,"PLAYSTATION",11)){
        VirtualFree(buf,0,MEM_RELEASE); closeDisc(&d);
        return finish(MB_ICONERROR,L"PS1のディスクとして読めません",d.t[0].audio?L"音楽CDのようです。PS1のディスクを入れてください。":L"PS1のディスクではないか、このドライブが必要な読み方に対応していません。\n別のPS1ディスクでも同じなら、ドライブ側の可能性が高いです。");
    }
    int mode=buf[15]; char id[40]; discId(&d,id);
    ULARGE_INTEGER fr; wchar_t dir[MAX_PATH]; lstrcpyW(dir,outPath); wchar_t*sl=wcsrchr(dir,L'\\'); if(sl)sl[1]=0;
    if(GetDiskFreeSpaceExW(dir,&fr,NULL,NULL)&&fr.QuadPart<(uint64_t)d.leadout*RAW){ VirtualFree(buf,0,MEM_RELEASE); closeDisc(&d); return finish(MB_ICONERROR,L"空き容量が足りません",L"保存先に800MBほどの空きを作るか、別の場所を選んでください。"); }

    char bin[64],cueN[64],*cue=malloc(16384); int cl;
    sprintf(bin,"%s.bin",id); sprintf(cueN,"%s.cue",id); cl=sprintf(cue,"FILE \"%s\" BINARY\r\n",bin);
    for(int i=0;i<d.n;i++){ int l=d.t[i].start; cl+=sprintf(cue+cl,"  TRACK %02d %s\r\n    INDEX 01 %02d:%02d:%02d\r\n",i+1,d.t[i].audio?"AUDIO":mode==1?"MODE1/2352":"MODE2/2352",l/4500,l/75%60,l%75); }

    wchar_t tmp[MAX_PATH+8]; _snwprintf(tmp,MAX_PATH+7,L"%ls.part",outPath); tmp[MAX_PATH+7]=0;
    zf=_wfopen(tmp,L"wb"); if(!zf){ free(cue); VirtualFree(buf,0,MEM_RELEASE); closeDisc(&d); return finish(MB_ICONERROR,L"保存できません",L"保存先に書き込めません。デスクトップなど別の場所を選んでください。"); }
    setvbuf(zf,NULL,_IOFBF,1<<20);
    Ent en[2]; Mem mm={cue,(size_t)cl};
    Src s; ZeroMemory(&s,sizeof s); s.d=&d; s.end=d.leadout; s.buf=buf; s.t0=GetTickCount(); s.mode=mode;
    setSpeed(&d,0xFFFF); SetThreadExecutionState(ES_CONTINUOUS|ES_SYSTEM_REQUIRED);
    int good=zipAdd(&en[0],cueN,memRead,&mm)&&zipAdd(&en[1],bin,zread,&s)&&!s.stopped&&en[1].size==(uint32_t)d.leadout*RAW&&zipEnd(en,2);
    if(fflush(zf))good=0; if(fclose(zf))good=0; zf=NULL; free(cue); VirtualFree(buf,0,MEM_RELEASE); closeDisc(&d); SetThreadExecutionState(ES_CONTINUOUS);
    if(cancelFlag){ DeleteFileW(tmp); return finish(0,L"中止しました",L""); }
    if(s.fatal){ DeleteFileW(tmp); return finish(MB_ICONERROR,L"読めない箇所が多すぎます",L"ディスクの汚れを、中心から外側へまっすぐ拭いてから、もう一度試してください。"); }
    if(!good){ DeleteFileW(tmp); return finish(MB_ICONERROR,L"保存に失敗しました",L"保存先の空き容量を確認して、もう一度試してください。"); }
    if(!MoveFileExW(tmp,outPath,MOVEFILE_REPLACE_EXISTING)) return finish(MB_ICONERROR,L"保存に失敗しました",L"同じ名前のファイルを別のソフトが使っています。閉じてからもう一度試してください。");
    if(s.bad){ _snwprintf(m,1023,L"データの読めなかった箇所が %d か所あります(最初は全体の %.1f%% の位置)。\n\nこのまま動くこともありますが、途中で止まる可能性があります。ディスクを拭いて、もう一度吸い出すのがおすすめです。",s.bad,s.firstBad*100.0/s.end); m[1023]=0; return finish(MB_ICONWARNING,L"保存しましたが、傷んだ箇所があります",m); }
    _snwprintf(m,1023,L"%hs を保存しました。データ部分はすべて検査済みで、壊れた箇所はありません。%ls\n\nこのzipをiPhoneに送って、PS1プレイヤーの「ゲームファイルを選ぶ」で選んでください。",id,s.audioBad?L"\n(音声に読みにくい箇所があり、音が一瞬途切れるかもしれません)":L""); m[1023]=0;
    finish(MB_ICONINFORMATION,L"吸い出しが終わりました",m); return 1;
}
static DWORD WINAPI worker(void*p){ (void)p; int r=dump(); PostMessageW(wMain,WM_DONE,r,0); return 0; }

