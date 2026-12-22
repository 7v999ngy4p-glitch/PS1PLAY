// PS1吸い出し: 自分のPS1ディスクを読み取り、cue+bin入りのzipを作るWindowsアプリ。
// テスト用: ps1dump.exe /sim disc.cue-bin.bin <track2開始セクタ> で実ドライブの代わりにファイルを使う。
#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <commdlg.h>
#include <shellapi.h>
#include <winioctl.h>
#include <ntddscsi.h>
#include <stdio.h>
#include <stdint.h>
#include "miniz.h"

#define RAW 2352
#define CHUNK 26                       // 26*2352 = 61152 (64KB以下)
#define WM_DONE (WM_APP+1)
enum { ID_DRIVE=100, ID_REFRESH, ID_START, ID_BAR, ID_STAT, ID_NOTE };

typedef struct { int no, audio; int start; } Track;
typedef struct { HANDLE h; FILE *sim; int simT2, simEnd; Track t[100]; int n, leadout; } Disc;

static HWND wMain, wDrive, wRefresh, wStart, wBar, wStat, wNote;
static HFONT font, fontB;
static volatile LONG cancelFlag; static int running;
static wchar_t outPath[MAX_PATH], drivePath[16], simPath[MAX_PATH]; static int simT2;
static wchar_t resTitle[128], resText[1024]; static int resIcon;

#include "core.h"

// ---------- 画面 ----------
static void listDrives(void){
    SendMessageW(wDrive,CB_RESETCONTENT,0,0); int n=0;
    if(simPath[0]){ SendMessageW(wDrive,CB_ADDSTRING,0,(LPARAM)L"T: (テスト)"); n++; }
    else for(wchar_t c=L'A';c<=L'Z';c++){ wchar_t p[4]={c,L':',L'\\',0}; if(GetDriveTypeW(p)!=DRIVE_CDROM) continue;
        wchar_t v[64]=L"",t[96]; UINT em=SetErrorMode(SEM_FAILCRITICALERRORS); GetVolumeInformationW(p,v,64,NULL,NULL,NULL,NULL,0); SetErrorMode(em);
        _snwprintf(t,95,v[0]?L"%c: %ls":L"%c:",c,v); t[95]=0; SendMessageW(wDrive,CB_ADDSTRING,0,(LPARAM)t); n++; }
    SendMessageW(wDrive,CB_SETCURSEL,0,0); EnableWindow(wStart,n>0);
    SetWindowTextW(wStat,n?L"ディスクを入れて「吸い出す」を押してください。":L"CDドライブが見つかりません。つないでから「更新」を押してください。");
}
static void ui(int run){ running=run; SetWindowTextW(wStart,run?L"中止":L"吸い出す"); EnableWindow(wStart,TRUE); EnableWindow(wDrive,!run); EnableWindow(wRefresh,!run); if(!run)SendMessageW(wBar,PBM_SETPOS,0,0); }
static void start(void){
    wchar_t t[96]=L""; GetWindowTextW(wDrive,t,95); if(!t[0]) return; _snwprintf(drivePath,15,L"\\\\.\\%c:",t[0]);
    if(!simPath[0]||!outPath[0]){
        OPENFILENAMEW f; ZeroMemory(&f,sizeof f); lstrcpyW(outPath,L"ゲーム名.zip"); f.lStructSize=sizeof f; f.hwndOwner=wMain; f.lpstrFilter=L"zipファイル\0*.zip\0"; f.lpstrFile=outPath; f.nMaxFile=MAX_PATH; f.lpstrDefExt=L"zip"; f.lpstrTitle=L"保存先とゲームの名前"; f.Flags=OFN_OVERWRITEPROMPT|OFN_PATHMUSTEXIST|OFN_NOCHANGEDIR;
        if(!GetSaveFileNameW(&f)) return;
    }
    cancelFlag=0; ui(1); CloseHandle(CreateThread(NULL,0,worker,NULL,0,NULL));
}
static LRESULT CALLBACK proc(HWND h,UINT m,WPARAM w,LPARAM l){
    switch(m){
    case WM_COMMAND:
        if(LOWORD(w)==ID_REFRESH) listDrives();
        if(LOWORD(w)==ID_START){ if(running){ InterlockedExchange(&cancelFlag,1); EnableWindow(wStart,FALSE); SetWindowTextW(wStat,L"中止しています…"); } else start(); }
        return 0;
    case WM_DEVICECHANGE: if(!running&&(w==0x8000||w==0x8004)) listDrives(); return TRUE;
    case WM_CTLCOLORSTATIC: SetBkMode((HDC)w,TRANSPARENT); return (LRESULT)GetSysColorBrush(COLOR_WINDOW);
    case WM_DONE: { ui(0); SetWindowTextW(wStat,resTitle); if(resIcon&&!simPath[0]) MessageBoxW(h,resText,resTitle,resIcon);
        if(w&&!simPath[0]){ wchar_t a[MAX_PATH+16]; _snwprintf(a,MAX_PATH+15,L"/select,\"%ls\"",outPath); ShellExecuteW(NULL,L"open",L"explorer.exe",a,NULL,SW_SHOW); }
        if(simPath[0]){ FILE*f=_wfopen(L"result.txt",L"wb"); if(f){ char u[4096]; int n=WideCharToMultiByte(CP_UTF8,0,resTitle,-1,u,4096,0,0); fwrite(u,1,n-1,f); fputc('\n',f); n=WideCharToMultiByte(CP_UTF8,0,resText,-1,u,4096,0,0); fwrite(u,1,n-1,f); fclose(f);} }
        return 0; }
    case WM_CLOSE: if(running&&MessageBoxW(h,L"吸い出しを中止して終了しますか?",L"PS1吸い出し",MB_YESNO|MB_ICONQUESTION)!=IDYES) return 0;
        if(running){ InterlockedExchange(&cancelFlag,1); for(int i=0;i<100&&running;i++){ MSG q; while(PeekMessageW(&q,NULL,0,0,PM_REMOVE)) DispatchMessageW(&q); Sleep(100);} }
        DestroyWindow(h); return 0;
    case WM_DESTROY: PostQuitMessage(0); return 0;
    } return DefWindowProcW(h,m,w,l);
}
static int dpi; static int S(int x){return MulDiv(x,dpi,96);}
static HWND mk(const wchar_t*c,const wchar_t*t,DWORD st,int x,int y,int w,int h,int id){ HWND k=CreateWindowExW(0,c,t,WS_CHILD|WS_VISIBLE|st,S(x),S(y),S(w),S(h),wMain,(HMENU)(INT_PTR)id,GetModuleHandleW(NULL),NULL); SendMessageW(k,WM_SETFONT,(WPARAM)font,1); return k; }
int WINAPI wWinMain(HINSTANCE hi,HINSTANCE p,PWSTR cmd,int show){
    (void)p;(void)cmd; int ac; wchar_t**av=CommandLineToArgvW(GetCommandLineW(),&ac);
    if(ac>=5&&!lstrcmpiW(av[1],L"/sim")){ lstrcpynW(simPath,av[2],MAX_PATH); simT2=_wtoi(av[3]); lstrcpynW(outPath,av[4],MAX_PATH); }
    edcInit(); INITCOMMONCONTROLSEX ic={sizeof ic,ICC_PROGRESS_CLASS|ICC_STANDARD_CLASSES}; InitCommonControlsEx(&ic);
    HDC dc=GetDC(NULL); dpi=GetDeviceCaps(dc,LOGPIXELSX); ReleaseDC(NULL,dc);
    font=CreateFontW(-S(15),0,0,0,400,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,L"Yu Gothic UI"); fontB=CreateFontW(-S(22),0,0,0,700,0,0,0,DEFAULT_CHARSET,0,0,CLEARTYPE_QUALITY,0,L"Yu Gothic UI");
    WNDCLASSW wc={0}; wc.lpfnWndProc=proc; wc.hInstance=hi; wc.lpszClassName=L"ps1dump"; wc.hbrBackground=GetSysColorBrush(COLOR_WINDOW); wc.hCursor=LoadCursor(NULL,IDC_ARROW); wc.hIcon=LoadIconW(hi,MAKEINTRESOURCEW(1)); RegisterClassW(&wc);
    DWORD st=WS_OVERLAPPED|WS_CAPTION|WS_SYSMENU|WS_MINIMIZEBOX; RECT r={0,0,S(460),S(284)}; AdjustWindowRect(&r,st,0);
    wMain=CreateWindowW(L"ps1dump",L"PS1吸い出し",st,CW_USEDEFAULT,CW_USEDEFAULT,r.right-r.left,r.bottom-r.top,NULL,NULL,hi,NULL);
    HWND t=mk(L"STATIC",L"PS1吸い出し",0,24,18,300,34,0); SendMessageW(t,WM_SETFONT,(WPARAM)fontB,1);
    mk(L"STATIC",L"CDドライブ",0,24,66,90,22,0);
    wDrive=mk(L"COMBOBOX",L"",CBS_DROPDOWNLIST|WS_TABSTOP|WS_VSCROLL,116,62,232,240,ID_DRIVE); wRefresh=mk(L"BUTTON",L"更新",WS_TABSTOP,358,61,78,29,ID_REFRESH);
    wStart=mk(L"BUTTON",L"吸い出す",BS_DEFPUSHBUTTON|WS_TABSTOP,24,106,412,44,ID_START);
    wBar=mk(PROGRESS_CLASSW,L"",PBS_SMOOTH,24,166,412,14,ID_BAR); SendMessageW(wBar,PBM_SETRANGE32,0,1000);
    wStat=mk(L"STATIC",L"",0,24,190,412,24,ID_STAT);
    wNote=mk(L"STATIC",L"自分が持っているディスク専用です。\nできたzipは、そのままPS1プレイヤーで選べます。",0,24,226,412,44,ID_NOTE);
    listDrives(); ShowWindow(wMain,show); if(simPath[0]) start();
    MSG m; while(GetMessageW(&m,NULL,0,0)>0) if(!IsDialogMessageW(wMain,&m)){ TranslateMessage(&m); DispatchMessageW(&m); } return 0;
}
