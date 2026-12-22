// BIOSのファイル機能でディスクのファイルを読み、結果を画面の色と文字に出すテスト
#include "common/hardware/gpu.h"
#include "common/syscalls/syscalls.h"
#define GP0 (*(volatile unsigned*)0x1f801810)
#define GP1 (*(volatile unsigned*)0x1f801814)
static void rect(int x,int y,int w,int h,unsigned c){GP0=0x02000000|c;GP0=(y<<16)|x;GP0=(h<<16)|w;}
static unsigned char buf[2048] __attribute__((aligned(4)));
int main(void){
  leaveCriticalSection();
  GP1=0;GP1=0x08000001;GP1=0x06c60260;GP1=0x07040010;GP1=0x05000000;GP1=0x03000000;
  GP0=0xe1000400;GP0=0xe3000000;GP0=0xe407ffff;GP0=0xe5000000;
  rect(0,0,320,240,0x804020);            // 青系: EXE起動OK
  int fd=syscall_open("cdrom:\\DATA.TXT;1",1);
  int n=fd>=0?syscall_read(fd,buf,2048):-1;
  int ok=n>0&&buf[0]=='O'&&buf[1]=='K';
  rect(40,40,96,160,ok?0x20c020:0x2020e0); // 緑=ファイル読込OK 赤=NG
  for(volatile int i=0;i<200000;i++);
  int f=0; for(;;){ for(volatile int i=0;i<300000;i++); f^=1; rect(192,40,96,160,f?0xffffff:0x00c0c0);}
}
