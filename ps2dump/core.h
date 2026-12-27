// 吸い出し本体(画面に依存しない部分)。DVD/CD-ROMを2048バイト単位で読み、そのままISOにする。
#define SEC 2048
#define CHUNK 32                       // 32*2048 = 64KB
#define TAIL 160                       // 末尾の「あるのに読めない」領域。中身は空なので0で埋める
typedef struct { HANDLE h; FILE *sim; int64_t total; } Disc;
static uint32_t u32(const uint8_t*b){return b[0]|b[1]<<8|b[2]<<16|(uint32_t)b[3]<<24;}

static int readSec(Disc*d,int64_t lba,int cnt,uint8_t*buf){
    if(d->sim){
        // テスト用の読み取りエラー(simErr): 1=600は2回失敗して成功 / 2=700は常に失敗 / 4=末尾150は常に失敗 / 8=1000以降は常に失敗
        static int tries;
        for(int64_t i=lba;i<lba+cnt;i++){ if((simErr&2)&&i==700) return 0; if((simErr&1)&&i==600&&tries<2){tries++;return 0;} if((simErr&4)&&i>=d->total-150) return 0; if((simErr&8)&&i>=1000) return 0; }
        _fseeki64(d->sim,lba*SEC,SEEK_SET); return fread(buf,SEC,cnt,d->sim)==(size_t)cnt;
    }
    LARGE_INTEGER p; p.QuadPart=lba*SEC; DWORD r=0;
    return SetFilePointerEx(d->h,p,NULL,FILE_BEGIN)&&ReadFile(d->h,buf,cnt*SEC,&r,NULL)&&r==(DWORD)cnt*SEC;
}
static int openDisc(Disc*d){
    ZeroMemory(d,sizeof *d); d->h=INVALID_HANDLE_VALUE;
    if(simPath[0]){ d->sim=_wfopen(simPath,L"rb"); if(!d->sim) return 0; _fseeki64(d->sim,0,SEEK_END); d->total=_ftelli64(d->sim)/SEC; return 1; }
    d->h=CreateFileW(drivePath,GENERIC_READ,FILE_SHARE_READ|FILE_SHARE_WRITE,NULL,OPEN_EXISTING,FILE_FLAG_SEQUENTIAL_SCAN,NULL);
    if(d->h==INVALID_HANDLE_VALUE) return -1;
    DWORD r; DeviceIoControl(d->h,FSCTL_ALLOW_EXTENDED_DASD_IO,NULL,0,NULL,0,&r,NULL);
    GET_LENGTH_INFORMATION li;
    for(int i=0;i<30&&!cancelFlag;i++){ // 入れた直後は回り始めるまで待つ
        if(DeviceIoControl(d->h,IOCTL_DISK_GET_LENGTH_INFO,NULL,0,&li,sizeof li,&r,NULL)){ d->total=li.Length.QuadPart/SEC; return 1; }
        DWORD e=GetLastError(); if(e!=ERROR_NOT_READY&&e!=ERROR_MEDIA_CHANGED&&i>=6) return 1; // 長さが取れないだけなら目次から求める
        Sleep(500);
    } return 0;
}
static void closeDisc(Disc*d){ if(d->sim)fclose(d->sim); if(d->h!=INVALID_HANDLE_VALUE)CloseHandle(d->h); }

static void status(const wchar_t*f,...){ wchar_t s[256]; va_list a; va_start(a,f); _vsnwprintf(s,255,f,a); s[255]=0; va_end(a); SetWindowTextW(wStat,s); }
static int finish(int icon,const wchar_t*t,const wchar_t*x){ resIcon=icon; lstrcpynW(resTitle,t,128); lstrcpynW(resText,x,1024); return 0; }

// SYSTEM.CNF を読む。戻り値: 2=PS2, 1=PS1, 0=どちらでもない。id には SLPM_666.11 のような番号
static int discId(Disc*d,uint8_t*s,char*id){
    uint32_t root=u32(s+158),lba=0; id[0]=0; // s には16番目のセクタが入っている
    for(int k=0;k<8&&!lba;k++){ if(!readSec(d,root+k,1,s)) return 0;
        for(int p=0;p<SEC-33&&s[p]>=34;p+=s[p]) if(s[p+32]>=10&&p+43<SEC&&!memcmp(s+p+33,"SYSTEM.CNF",10)) lba=u32(s+p+2); }
    if(!lba||!readSec(d,lba,1,s)) return 0;
    s[SEC-1]=0; int ps2=strstr((char*)s,"BOOT2")!=NULL;
    char*q=strstr((char*)s,ps2?"cdrom0:":"cdrom:"); if(q){ q=strchr(q,':')+1; while(*q=='\\'||*q=='/')q++;
        int n=0; while(n<20&&((q[n]>='A'&&q[n]<='Z')||(q[n]>='a'&&q[n]<='z')||(q[n]>='0'&&q[n]<='9')||q[n]=='_'||q[n]=='.')){ id[n]=q[n]; n++; } id[n]=0; }
    return ps2?2:1;
}
static int dump(void){
    Disc d; wchar_t m[1024]; status(L"ディスクを確認しています…");
    int r=openDisc(&d);
    if(r<0) return finish(MB_ICONERROR,L"ドライブを開けません",L"ほかのソフトがドライブを使っていないか確認してください。\n閉じてもだめなときは、このアプリを右クリックして「管理者として実行」を試してください。");
    if(cancelFlag){ closeDisc(&d); return finish(0,L"中止しました",L""); }
    if(!r){ closeDisc(&d); return finish(MB_ICONERROR,L"ディスクを読めません",L"ディスクが入っているか、向きが合っているか確認してください。\n入れた直後なら、少し待ってからもう一度押してください。\n\nPS2のディスクはほとんどがDVDなので、CD専用のドライブでは読めません。"); }
    uint8_t*buf=VirtualAlloc(NULL,CHUNK*SEC,MEM_COMMIT|MEM_RESERVE,PAGE_READWRITE); FILE*f=NULL; wchar_t tmp[MAX_PATH+8]; tmp[0]=0;
    #define FAIL(t,x) do{ if(f)fclose(f); if(tmp[0])DeleteFileW(tmp); VirtualFree(buf,0,MEM_RELEASE); closeDisc(&d); SetThreadExecutionState(ES_CONTINUOUS); return finish(MB_ICONERROR,t,x); }while(0)
    int ok=0; for(int i=0;i<5&&!ok;i++) ok=readSec(&d,16,1,buf);
    if(!ok) FAIL(L"ディスクを読めません",L"ディスクの汚れを拭いて、もう一度試してください。\n\nPS2のディスクはほとんどがDVDなので、CD専用のドライブでは読めません。");
    if(memcmp(buf+1,"CD001",5)) FAIL(L"PS2のディスクではないようです",L"PS2のゲームディスクを入れてください。");
    int64_t vol=u32(buf+80); if(d.total<vol) d.total=vol;
    char id[24]; int kind=discId(&d,buf,id);
    if(kind==1) FAIL(L"PS1のディスクです",L"PS1のディスクは「PS1吸い出し」のほうを使ってください。");
    if(kind!=2) FAIL(L"PS2のディスクではないようです",L"PS2のゲームに必要な情報が見つかりませんでした。\nディスクの汚れを拭くか、別のディスクで試してください。");

    int64_t bytes=d.total*SEC; wchar_t dir[MAX_PATH],fs[32]=L""; lstrcpyW(dir,outPath); wchar_t*sl=wcsrchr(dir,L'\\'); if(sl)sl[1]=0;
    wchar_t root[MAX_PATH]; if(bytes>0xFFFFFFFFll&&GetVolumePathNameW(dir,root,MAX_PATH)&&GetVolumeInformationW(root,NULL,0,NULL,NULL,NULL,fs,32)&&!wcsncmp(fs,L"FAT",3))
        FAIL(L"この保存先には入りません",L"このゲームは4GBを超えていて、保存先(FAT32のSDカードやUSBメモリ)には大きすぎます。\nデスクトップなど、パソコンの中を選んでください。");
    ULARGE_INTEGER fr; if(GetDiskFreeSpaceExW(dir,&fr,NULL,NULL)&&fr.QuadPart<(uint64_t)bytes){ _snwprintf(m,1023,L"このゲームには約%.1fGBの空きが必要です。空きを作るか、別の場所を選んでください。",bytes/1073741824.0); m[1023]=0; FAIL(L"空き容量が足りません",m); }

    _snwprintf(tmp,MAX_PATH+7,L"%ls.part",outPath); tmp[MAX_PATH+7]=0; f=_wfopen(tmp,L"wb");
    if(!f){ tmp[0]=0; FAIL(L"保存できません",L"保存先に書き込めません。デスクトップなど別の場所を選んでください。"); }
    setvbuf(f,NULL,_IOFBF,1<<20); SetThreadExecutionState(ES_CONTINUOUS|ES_SYSTEM_REQUIRED);
    int bad=0,good=1; int64_t firstBad=0,run=0; DWORD t0=GetTickCount(),last=0;
    for(int64_t pos=0;pos<d.total&&good&&!cancelFlag;){
        int n=d.total-pos<CHUNK?(int)(d.total-pos):CHUNK;
        if(!readSec(&d,pos,n,buf)) for(int i=0;i<n&&!cancelFlag;i++){ // 1つずつ読み直す
            int64_t lba=pos+i; int tail=lba>=d.total-TAIL&&lba>=vol-TAIL, got=0;
            for(int k=0;k<(tail?1:8)&&!got&&!cancelFlag;k++){
                if(k){ status(L"読みにくい箇所を読み直しています… (%d回目)",k+1); if(k>=3&&!d.sim){ static __attribute__((aligned(4096))) uint8_t away[SEC]; readSec(&d,lba>9000?lba-9000:lba+9000,1,away); } }
                got=readSec(&d,lba,1,buf+i*SEC);
            }
            if(got){ run=0; continue; }
            ZeroMemory(buf+i*SEC,SEC); if(tail) continue;
            if(!bad) firstBad=lba;
            bad++; if(++run>=64||bad>500) FAIL(L"読めない箇所が多すぎます",L"ディスクの汚れを、中心から外側へまっすぐ拭いてから、もう一度試してください。");
        }
        good=fwrite(buf,SEC,n,f)==(size_t)n; pos+=n;
        DWORD el=GetTickCount()-t0; if(el-last<200&&pos<d.total) continue;
        last=el; int pc=(int)(pos*1000/d.total); PostMessageW(wBar,PBM_SETPOS,pc,0);
        if(el>5000){ int left=(int)((double)el/pos*(d.total-pos)/1000); status(L"吸い出し中… %d%%  残り 約%d分%02d秒",pc/10,left/60,left%60); } else status(L"吸い出し中… %d%%",pc/10);
    }
    if(fflush(f))good=0; if(fclose(f))good=0; f=NULL; VirtualFree(buf,0,MEM_RELEASE); closeDisc(&d); SetThreadExecutionState(ES_CONTINUOUS);
    if(cancelFlag){ DeleteFileW(tmp); return finish(0,L"中止しました",L""); }
    if(!good){ DeleteFileW(tmp); return finish(MB_ICONERROR,L"保存に失敗しました",L"保存先の空き容量を確認して、もう一度試してください。"); }
    if(!MoveFileExW(tmp,outPath,MOVEFILE_REPLACE_EXISTING)) return finish(MB_ICONERROR,L"保存に失敗しました",L"同じ名前のファイルを別のソフトが使っています。閉じてからもう一度試してください。");
    if(bad){ _snwprintf(m,1023,L"読めなかった箇所が %d か所あります(最初は全体の %.1f%% の位置)。\n\nこのまま動くこともありますが、途中で止まる可能性があります。ディスクを拭いて、もう一度吸い出すのがおすすめです。",bad,firstBad*100.0/d.total); m[1023]=0; finish(MB_ICONWARNING,L"保存しましたが、傷んだ箇所があります",m); return 1; }
    _snwprintf(m,1023,L"%hs を保存しました(%.2fGB)。\n\nこのISOをiPadの「このiPad内」に入れて、「PS2お試し」で選んでください。",id,bytes/1073741824.0); m[1023]=0;
    finish(MB_ICONINFORMATION,L"吸い出しが終わりました",m); return 1;
}
static DWORD WINAPI worker(void*p){ (void)p; int r=dump(); PostMessageW(wMain,WM_DONE,r,0); return 0; }
