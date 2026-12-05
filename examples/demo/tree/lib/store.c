int store(int x) { return commit(x); }
int commit(int x) { return x; }
int log_msg(const char *f, int v) { return v; }
