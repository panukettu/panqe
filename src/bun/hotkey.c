/*
 * A system-wide hotkey for the main process (window.toggle in keybindings.json), through
 * Carbon's RegisterEventHotKey: unlike an NSEvent global monitor (Electrobun's
 * GlobalShortcut) it needs no Accessibility permission, sees no other key
 * presses, and consumes the press. macOS only.
 *
 * Compiled at launch by bun:ffi's cc (TinyCC). TinyCC can't read the SDK
 * headers, so the types are spelled out and every API is looked up with dlsym.
 * Carbon and Text Input Sources are main-thread APIs: the exported functions
 * run their work on the AppKit main thread and wait for it.
 */

typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned int u32;
typedef int i32;
typedef unsigned long long u64;
typedef unsigned long ulong;

typedef void *(*dlopen_fn)(const char *path, int mode);
typedef void *(*dlsym_fn)(void *handle, const char *name);

/* Every member is pointer-sized and filled, in order, from NAMES. */
static struct {
  void (*dispatch_sync_f)(void *queue, void *context, void (*work)(void *));
  void *main_queue; /* _dispatch_main_q: dispatch_get_main_queue() returns its address */
  i32 (*pthread_main_np)(void);
  void *(*GetApplicationEventTarget)(void);
  i32 (*InstallEventHandler)(void *target, void *handler, ulong count, const void *types,
                             void *data, void **out);
  i32 (*RegisterEventHotKey)(u32 code, u32 modifiers, u64 id, void *target, u32 options,
                             void **out);
  i32 (*UnregisterEventHotKey)(void *ref);
  void *(*TISCopyCurrentKeyboardLayoutInputSource)(void);
  void *(*TISCopyCurrentASCIICapableKeyboardLayoutInputSource)(void);
  void *(*TISGetInputSourceProperty)(void *source, void *key);
  void **kTISPropertyUnicodeKeyLayoutData;
  const void *(*CFDataGetBytePtr)(void *data);
  void (*CFRelease)(void *object);
  i32 (*UCKeyTranslate)(const void *layout, u16 code, u16 action, u32 modifiers, u32 keyboard,
                        u32 options, u32 *dead, ulong max, ulong *length, u16 *text);
  u8 (*LMGetKbdType)(void);
} api;

static const char *NAMES[] = {
  "dispatch_sync_f",
  "_dispatch_main_q",
  "pthread_main_np",
  "GetApplicationEventTarget",
  "InstallEventHandler",
  "RegisterEventHotKey",
  "UnregisterEventHotKey",
  "TISCopyCurrentKeyboardLayoutInputSource",
  "TISCopyCurrentASCIICapableKeyboardLayoutInputSource",
  "TISGetInputSourceProperty",
  "kTISPropertyUnicodeKeyLayoutData",
  "CFDataGetBytePtr",
  "CFRelease",
  "UCKeyTranslate",
  "LMGetKbdType",
};

/** Bun's threadsafe JSCallback: queues the press to the JS thread. */
static void (*on_press)(void);
static void *handler_ref;
static void *hotkey_ref;

static i32 on_event(void *call, void *event, void *data) {
  if (on_press) on_press();
  return 0; /* noErr: handled */
}

static void on_main(void *context, void (*work)(void *)) {
  if (api.pthread_main_np()) work(context);
  else api.dispatch_sync_f(api.main_queue, context, work);
}

/**
 * Look up the APIs and keep `callback` for presses. 0, -1 when Carbon won't
 * load, or -(2 + i) when NAMES[i] is missing.
 */
i32 hotkey_init(void *dlopen_ptr, void *dlsym_ptr, void *callback) {
  dlopen_fn open = (dlopen_fn)dlopen_ptr;
  dlsym_fn sym = (dlsym_fn)dlsym_ptr;
  void **slots = (void **)&api;
  ulong count = sizeof(NAMES) / sizeof(NAMES[0]);
  ulong i;
  if (!open("/System/Library/Frameworks/Carbon.framework/Carbon", 1 /* RTLD_LAZY */)) return -1;
  for (i = 0; i < count; i++) {
    slots[i] = sym((void *)-2 /* RTLD_DEFAULT */, NAMES[i]);
    if (!slots[i]) return -(i32)(2 + i);
  }
  on_press = (void (*)(void))callback;
  return 0;
}

struct set_job {
  u32 code;
  u32 modifiers;
  i32 status;
};

static void set_on_main(void *context) {
  struct set_job *job = (struct set_job *)context;
  u32 types[2];
  job->status = 0;
  if (!handler_ref) {
    types[0] = 0x6B657962; /* kEventClassKeyboard, 'keyb' */
    types[1] = 5;          /* kEventHotKeyPressed */
    job->status = api.InstallEventHandler(api.GetApplicationEventTarget(), (void *)on_event, 1,
                                          types, 0, &handler_ref);
    if (job->status) {
      handler_ref = 0;
      return;
    }
  }
  if (hotkey_ref) {
    api.UnregisterEventHotKey(hotkey_ref);
    hotkey_ref = 0;
  }
  if (job->code == 0xFFFFFFFF) return;
  /* EventHotKeyID { 'pnqe', 1 }, an 8-byte struct passed like a u64. */
  job->status = api.RegisterEventHotKey(job->code, job->modifiers, 0x706E7165ULL | (1ULL << 32),
                                        api.GetApplicationEventTarget(), 0, &hotkey_ref);
  if (job->status) hotkey_ref = 0;
}

/**
 * Register the hotkey (a virtual key code and Carbon modifier bits), replacing
 * the previous one; code 0xFFFFFFFF only removes it. 0 or a Carbon OSStatus.
 */
i32 hotkey_set(u32 code, u32 modifiers) {
  struct set_job job;
  job.code = code;
  job.modifiers = modifiers;
  job.status = 0;
  on_main(&job, set_on_main);
  return job.status;
}

struct key_job {
  u32 character;
  i32 result;
};

static void *layout_data(void *source) {
  return source ? api.TISGetInputSourceProperty(source, *api.kTISPropertyUnicodeKeyLayoutData) : 0;
}

static void key_on_main(void *context) {
  struct key_job *job = (struct key_job *)context;
  void *source = api.TISCopyCurrentKeyboardLayoutInputSource();
  void *data = layout_data(source);
  const void *layout;
  u32 keyboard, shift, code, dead;
  ulong length;
  u16 text[4];
  job->result = -1;
  /* Input methods (Japanese, Chinese…) have no layout data; use the ASCII-capable layout. */
  if (!data) {
    if (source) api.CFRelease(source);
    source = api.TISCopyCurrentASCIICapableKeyboardLayoutInputSource();
    data = layout_data(source);
  }
  if (data) {
    layout = api.CFDataGetBytePtr(data);
    keyboard = api.LMGetKbdType();
    for (shift = 0; shift < 2 && job->result < 0; shift++) {
      for (code = 0; code < 128; code++) {
        dead = 0;
        length = 0;
        /* kUCKeyActionDisplay; Carbon shiftKey >> 8; kUCKeyTranslateNoDeadKeysMask */
        if (api.UCKeyTranslate(layout, (u16)code, 3, shift ? 2 : 0, keyboard, 1, &dead, 4, &length,
                               text) == 0 &&
            length == 1 && text[0] == job->character) {
          job->result = (i32)(code | (shift << 16));
          break;
        }
      }
    }
  }
  if (source) api.CFRelease(source);
}

/**
 * The virtual key code that types `character` in the current keyboard layout,
 * with bit 16 set when it takes Shift; -1 when no key types it.
 */
i32 hotkey_keycode(u32 character) {
  struct key_job job;
  job.character = character;
  job.result = -1;
  on_main(&job, key_on_main);
  return job.result;
}
