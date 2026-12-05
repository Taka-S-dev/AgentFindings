#include "ops.h"
static int run(struct ops *o, int x) { if (x > 0) return o->read(x); return helper(x); }
int main(int argc, char **argv) {
#ifdef USE_FAST
  return fast_path(argc);
#else
  struct ops *o = pick_ops(argc);
  for (int i = 0; i < argc; i++) run(o, i);
  return 0;
#endif
}
