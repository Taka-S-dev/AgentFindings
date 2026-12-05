#include "ops.h"
static int file_read(int x) { return helper(x) + 1; }
static int mem_read(int x) { return x * 2; }
static int file_write(int x) { return log_msg("write %d", x); }
static struct ops file_ops = { .read = file_read, .write = file_write };
static struct ops mem_ops = { mem_read, 0 };
struct ops *pick_ops(int n) { return n ? &file_ops : &mem_ops; }
int helper(int x) { if (x < 0) log_msg("bad value %d", x); return store(x); }
