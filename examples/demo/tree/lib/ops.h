struct ops { int (*read)(int); int (*write)(int); };
struct ops *pick_ops(int n);
int helper(int x);
int fast_path(int x);
