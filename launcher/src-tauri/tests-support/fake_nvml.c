/* Test stand-in for nvml.dll. Never shipped. */
#define X __declspec(dllexport)
static int dev;
X int nvmlInit_v2(void){return 0;}
X int nvmlDeviceGetHandleByIndex_v2(unsigned i, void**d){*d=&dev;return i?2:0;}
X int nvmlDeviceGetUtilizationRates(void*d, unsigned*u){if(d!=&dev)return 2;u[0]=97;u[1]=40;return 0;}
X int nvmlDeviceGetMemoryInfo(void*d, unsigned long long*m){m[0]=6439305216ULL;m[2]=5000000000ULL;m[1]=m[0]-m[2];return 0;}
X int nvmlDeviceGetPowerUsage(void*d, unsigned*p){*p=94500;return 0;}
X int nvmlDeviceGetEnforcedPowerLimit(void*d, unsigned*p){*p=12345;return 3;}
X int nvmlDeviceGetTemperature(void*d, unsigned k, unsigned*t){if(k)return 2;*t=71;return 0;}
X int nvmlDeviceGetClockInfo(void*d, unsigned k, unsigned*c){*c=k==0?2370:k==2?8000:0;return 0;}
