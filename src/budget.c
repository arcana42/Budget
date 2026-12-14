/* Budget Dashboard. C17 engine; imports emit results synchronously to the
 * browser. */
#include <ctype.h>
#include <limits.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

#define IMPORT(n) __attribute__((import_module("budget"), import_name(n)))
IMPORT("entry")
void send_entry(const char *, const char *, const char *, double, int);
IMPORT("report_entry") void report_entry(const char *, const char *, const char *, double, int, const char *);
IMPORT("bank_detected") void bank_detected(void);
IMPORT("period") void send_period(const char *, int);
IMPORT("group") void send_group(int, int, double, double, double, const int64_t *);
IMPORT("month") void send_month(int, int, double);
static int space(char c) { return isspace((unsigned char)c); }
static int digit(char c) { return c >= '0' && c <= '9'; }
static int word(char c) { return isalnum((unsigned char)c) || c == '_'; }
static char *skip(char *s) {
  while (space(*s))
    s++;
  return s;
}
static char *trim(char *s) {
  s = skip(s);
  size_t n = strlen(s);
  while (n && space(s[n - 1]))
    s[--n] = 0;
  return s;
}
static int starts(const char *p, const char *s) {
  return !strncasecmp(p, s, strlen(s));
}
static int hasword(const char *s, const char *w) {
  size_t n = strlen(w);
  for (const char *p = s; *p; p++)
    if ((p == s || !word(p[-1])) && starts(p, w) && !word(p[n]))
      return 1;
  return 0;
}
static char *copy_n(const char *s, size_t n) {
  char *r = malloc(n + 1);
  if (r) {
    memcpy(r, s, n);
    r[n] = 0;
  }
  return r;
}
static int number(char **p, int limit, int *width) {
  int n = 0, i = 0;
  while (i < limit && digit(**p)) {
    n = n * 10 + *(*p)++ - '0';
    i++;
  }
  *width = i;
  return n;
}
static const char *months[] = {"january",   "february", "march",    "april",
                               "may",       "june",     "july",     "august",
                               "september", "october",  "november", "december"};
static int read_month(char **pp) {
  char *p = *pp, *q = p;
  while (isalpha((unsigned char)*q))
    q++;
  size_t n = q - p;
  for (int i = 0; i < 12; i++)
    if ((n == 3 || n == strlen(months[i]) || (i == 8 && n == 4)) &&
        !strncasecmp(p, months[i], n)) {
      *pp = q + (*q == '.');
      return i + 1;
    }
  return 0;
}
static int valid(int y, int m, int d) {
  static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return y >= 1000 && y <= 9999 && m >= 1 && m <= 12 && d >= 1 &&
         d <= days[m - 1] +
                  (m == 2 && y % 4 == 0 && (y % 100 != 0 || y % 400 == 0));
}
/* Return consumed characters, keeping the first transaction date and removing
   additional posting dates only for the displayed description and group. */
static int read_date(char *s, int year, int end, int *out, int range_mode) {
  char *p = skip(s), *q;
  int m = 0, d = 0, y = year, explicit = 0, w = 0;
  if (digit(*p)) {
    int a = number(&p, 4, &w);
    q = skip(p);
    if (w == 4 && *q == '-') {
      y = a;
      explicit = 1;
      p = q + 1;
      m = number(&p, 2, &w);
      if (!w || *p != '-')
        return 0;
      p++;
      d = number(&p, 2, &w);
      if (!w)
        return 0;
    } else if (w <= 2 && (*q == '/' || *q == '-') && digit(*skip(q + 1))) {
      m = a;
      p = skip(q + 1);
      d = number(&p, 2, &w);
      q = skip(p);
      if ((*q == '/' || *q == '-') && digit(*skip(q + 1))) {
        p = skip(q + 1);
        y = number(&p, 4, &w);
        if (w != 2 && w != 4)
          return 0;
        if (w == 2)
          y += y >= 69 ? 1900 : 2000;
        explicit = 1;
      }
    } else if (w <= 2) {
      d = a;
      p = q;
      if (*p == '-')
        p++;
      m = read_month(&p);
      if (!m)
        return 0;
    } else
      return 0;
  } else {
    m = read_month(&p);
    if (!m)
      return 0;
    p = skip(p);
    if (*p == '-')
      p++;
    d = number(&p, 2, &w);
    if (!w)
      return 0;
  }
  if (!explicit) {
    q = p;
    if (*q == ',')
      q++;
    if (space(*q)) {
      q = skip(q);
      char *t = q;
      int v = number(&t, 4, &w);
      if (w == 4 && !digit(*t) && v >= 1000) {
        p = t;
        y = v;
        explicit = 1;
      }
    }
  }
  if (*p && !space(*p) && !strchr(",;:|", *p) &&
      !(range_mode && (*p == '-' || (unsigned char)*p == 0xe2)))
    return 0;
  if (range_mode && !explicit)
    return 0;
  if (!explicit && end && y * 10000 + m * 100 + d > end)
    y--;
  if (!valid(y, m, d))
    return 0;
  *out = y * 10000 + m * 100 + d;
  return (int)(p - s);
}
static int statement_end(char *text, int yr) {
  int best = 0;
  char *start = NULL;
  size_t len = 0;
  for (char *p = text; *p; p++) {
    if (!digit(*p) || (p > text && word(p[-1])))
      continue;
    int a, b, n = read_date(p, yr, 0, &a, 1);
    if (!n)
      continue;
    char *q = skip(p + n);
    if (*q == '-')
      q++;
    else if (starts(q, "–"))
      q += 3;
    else if (starts(q, "through"))
      q += 7;
    else if (starts(q, "thru"))
      q += 4;
    else
      continue;
    q = skip(q);
    int k = read_date(q, yr, 0, &b, 1);
    if (k && b >= a && b > best) {
      best = b;
      start = p;
      len = q + k - p;
    }
  }
  if (best) {
    char save = start[len];
    start[len] = 0;
    send_period(start, best);
    start[len] = save;
  }
  return best;
}
static char *strip_dates(char *s, int y, int end) {
  int dt, n;
  s = trim(s);
  while ((n = read_date(s, y, end, &dt, 0))) {
    s += n;
    while (*s && (space(*s) || strchr(",;:|", *s)))
      s++;
  }
  return s;
}
static int withdrawal(char *s) {
  return starts(s, "withdrawal") || starts(s, "withdrawl");
}
/* Skip complete reference tokens, including codes with embedded digits. */
static char *merchant_word(char *s, int year, int end, int bank, int keep_case) {
  for (;;) {
    s = strip_dates(s, year, end);
    if (!*s) return NULL;
    char *t = s;
    int numbered = 0, letters = 0;
    while (*t && !space(*t)) {
      numbered |= digit(*t) != 0;
      letters |= isalpha((unsigned char)*t) || (unsigned char)*t >= 128;
      ++t;
    }
    if (numbered || !letters) { s = t; continue; }
    char save = *t;
    *t = 0;
    char *month = s;
    if ((bank && (withdrawal(s) || starts(s, "ach"))) ||
        (read_month(&month) && !*month)) {
      *t = save;
      s = t;
      continue;
    }
    char *next = save ? t + 1 : t;
    const char *punct = ".,;:()[]{}<>\"'*";
    while (*s && strchr(punct, *s)) ++s;
    while (t > s && strchr(punct, t[-1])) *--t = 0;
    if (!strcasecmp(s, "the") || !strcasecmp(s, "sp")) {
      s = next;
      continue;
    }
    if (!keep_case || !strchr(s, '.'))
      for (char *p = s; *p; ++p) *p = (char)toupper((unsigned char)*p);
    return s;
  }
}
static char *group_key(char *s, int year, int end, int bank) {
  s = strip_dates(s, year, end);
  char *star = strchr(s, '*'), *key = NULL;
  if (star) {
    *star = 0;
    char *suffix = skip(star + 1);
    if (digit(*suffix)) {
      key = merchant_word(s, year, end, bank, 1);
      if (!key) key = merchant_word(suffix, year, end, bank, 0);
    } else {
      key = merchant_word(suffix, year, end, bank, 0);
      if (!key) key = merchant_word(s, year, end, bank, 1);
    }
  } else key = merchant_word(s, year, end, bank, 0);
  return key ? key : "UNGROUPED";
}
typedef struct {
  char *first, *after;
  int64_t cents;
} Money;
static int amount(char *s, Money *m) {
  for (char *p = s; *p; p++) {
    if (p > s && (digit(p[-1]) || p[-1] == '.'))
      continue;
    char *q = p;
    int neg = 0, par = 0;
    if (*q == '(') {
      neg = par = 1;
      q = skip(q + 1);
    }
    if (*q == '-' || *q == '+') {
      neg |= *q == '-';
      q = skip(q + 1);
    }
    if (*q == '$')
      q = skip(q + 1);
    if (!digit(*q))
      continue;
    int64_t v = 0;
    while (digit(*q) || (*q == ',' && digit(q[1]))) {
      if (digit(*q)) {
        if (v > 90000000000LL)
          return 0;
        v = v * 10 + *q - '0';
      }
      q++;
    }
    if (*q != '.' || !digit(q[1]) || !digit(q[2]) || digit(q[3]))
      continue;
    v = v * 100 + (q[1] - '0') * 10 + q[2] - '0';
    q += 3;
    if (par) {
      q = skip(q);
      if (*q != ')')
        continue;
      q++;
    }
    *m = (Money){p, q, neg ? -v : v};
    return 1;
  }
  return 0;
}
static int emit(char *desc, int64_t cents, char *raw, int charges, int year,
                int end, int dt, int bank) {
  if (!cents || hasword(desc, "balance") || hasword(desc, "deposit") ||
      (!bank && hasword(desc, "payment")))
    return 0;
  if (!dt)
    read_date(desc, year, end, &dt, 0);
  desc = strip_dates(desc, year, end);
  if (!*desc)
    return 0;
  if (bank && withdrawal(desc) && cents < 0)
    cents = -cents;
  if (charges && cents <= 0)
    return 0;
  char *tmp = copy_n(desc, strlen(desc));
  if (!tmp)
    return -1;
  send_entry(desc, group_key(tmp, year, end, bank), raw, (double)cents, dt);
  free(tmp);
  return 0;
}
static int footer(char *s) {
  static const char *const terms[] = {"customer service",
                                      "privacy",
                                      "terms",
                                      "www.",
                                      "http:",
                                      "https:",
                                      "address changes",
                                      "important information",
                                      "contact us",
                                      "statement date",
                                      "account number",
                                      "minimum payment",
                                      "payment due",
                                      "total fees",
                                      "total interest",
                                      "rewards",
                                      "credit limit",
                                      "available credit",
                                      NULL};
  int zip = 0;
  for (char *p = s; *p; p++) {
    for (int i = 0; terms[i]; i++)
      if (starts(p, terms[i]))
        return 1;
    if (starts(p, "page ") && digit(*skip(p + 5)))
      return 1;
    if (digit(*p) && (p == s || !word(p[-1]))) {
      char *q = p;
      while (digit(*q))
        q++;
      if (q - p == 5 && !word(*q))
        zip = 1;
    }
  }
  const char *addr[] = {"ave",  "avenue", "st",    "street", "rd",    "road",
                        "blvd", "ln",     "lane",  "dr",     "drive", "suite",
                        "ste",  "apt",    "floor", NULL};
  if (zip)
    for (int i = 0; addr[i]; i++)
      if (hasword(s, addr[i]))
        return 1;
  return 0;
}
/* Reassign a calendar month, preserving the day up to the target month's end. */
int next_month(int ym) {
  if (!ym || ym >= 999912) return 0;
  return ym % 100 == 12 ? (ym / 100 + 1) * 100 + 1 : ym + 1;
}
int in_month(int date, int ym) {
  int day = date ? date % 100 : 1;
  while (day > 1 && !valid(ym / 100, ym % 100, day)) --day;
  return ym * 100 + day;
}

int pdf_period(char *text, int year) { return statement_end(text, year); }

/* Only ignore a card suffix when a table header identifies the column.
   Keep the complete line for Raw and require a valid date after the suffix. */
static char *after_card(char *s, int year, int end) {
  char *p = s;
  while (*p == '*' || *p == 'x' || *p == 'X' || *p == '-') ++p;
  if (p != s) p = skip(p);
  for (int i = 0; i < 4; ++i) {
    if (!digit(*p)) return s;
    ++p;
  }
  if (!space(*p)) return s;
  int dt;
  p = skip(p);
  return read_date(p, year, end, &dt, 0) ? p : s;
}

int parse_pdf(char *text, int year, int charges, int prefix, int bank, int card) {
  int end = statement_end(text, year);
  if (end)
    year = end / 10000;
  for (char *p = text; *p;) {
    char *q = strpbrk(p, "\r\n");
    if (q)
      *q = 0;
    char *raw = trim(p);
    char *s = card ? after_card(raw, year, end) : raw;
    int dt = 0;
    Money m;
    if ((read_date(s, year, end, &dt, 0) || !prefix) && !footer(s) &&
        amount(s, &m)) {
      char *desc = copy_n(s, strlen(s));
      if (!desc)
        return -1;
      size_t i = m.first - s;
      desc[i] = ' ';
      strcpy(desc + i + 1, m.after);
      int r = emit(desc, m.cents, raw, charges, year, end, dt, bank);
      free(desc);
      if (r)
        return r;
    }
    if (!q)
      break;
    p = q + 1;
  }
  return 0;
}
/* RFC-style quoted fields are decoded in-place; raw record is copied first. */
int parse_csv(char *text, int year, int charges, int bank, int end) {
  if (!strncmp(text, "\xef\xbb\xbf", 3))
    text += 3;
  int auto_mode = bank == 2, gi=-1, si=-1;
  if(auto_mode) bank=0;
  int card = 0, first = 1, di = -1, ai = -1, ti = -1, wi = -1, ii = -1, ri = -1;
  if (end) year = end / 10000;
  char *p = text;
  while (*p) {
    char *begin = p;
    int quoted = 0;
    while (*p) {
      if (*p == '"') {
        if (quoted && p[1] == '"') {
          p += 2;
          continue;
        }
        quoted = !quoted;
      }
      if (!quoted && (*p == '\n' || *p == '\r'))
        break;
      p++;
    }
    if (quoted)
      return -2;
    char *next = p;
    if (*next) {
      char sep = *next++;
      if (sep == '\r' && *next == '\n')
        next++;
    }
    *p = 0;
    if (!*skip(begin)) {
      p = next;
      continue;
    }
    char *raw = copy_n(begin, strlen(begin));
    if (!raw)
      return -1;
    int capacity = 16, n = 0;
    char **cells = malloc(capacity * sizeof *cells);
    if (!cells) {
      free(raw);
      return -1;
    }
    char *src = begin, *dst = begin;
    for (;;) {
      if (n == capacity) {
        capacity *= 2;
        char **v = realloc(cells, capacity * sizeof *cells);
        if (!v) {
          free(raw);
          free(cells);
          return -1;
        }
        cells = v;
      }
      cells[n++] = dst;
      quoted = 0;
      while (*src) {
        if (*src == '"') {
          if (quoted && src[1] == '"') {
            *dst++ = '"';
            src += 2;
            continue;
          }
          quoted = !quoted;
          src++;
          continue;
        }
        if (*src == ',' && !quoted)
          break;
        *dst++ = *src++;
      }
      int more = *src == ',';
      if (more)
        src++;
      *dst++ = 0;
      if (!more)
        break;
    }
    if (first || (gi<0 && di<0 && (bank||auto_mode) && wi<0 && ii<0)) {
      if (n > 1 && starts(trim(cells[0]), "card") && hasword(cells[0], "ending") && hasword(cells[0], "in")) card = 1;
      int d=-1, a=-1, t=-1, w=-1, dep=-1, raw_col=-1, group_col=-1, source_col=-1;
      for (int i=0; i<n; i++) {
        char *h=trim(cells[i]);
        if (!strcasecmp(h,"description") || !strcasecmp(h,"transaction") ||
            !strcasecmp(h,"transactions") || !strcasecmp(h,"details") ||
            !strcasecmp(h,"transaction description") || !strcasecmp(h,"transaction details")) d=i;
        if (!strcasecmp(h,"date") || !strcasecmp(h,"transaction date") ||
            !strcasecmp(h,"post date") || !strcasecmp(h,"posting date")) t=i;
        if (!strcasecmp(h,"amount")) a=i;
        if (!strcasecmp(h,"raw")) raw_col=i;
        if (!strcasecmp(h,"group key")) group_col=i;
        if (!strcasecmp(h,"source file")) source_col=i;
        if (bank || auto_mode) {
          if (hasword(h,"withdraw") || hasword(h,"withdrawal") || hasword(h,"withdrawals") || hasword(h,"withdrawls") ||
              hasword(h,"debit") || hasword(h,"debits") || !strcasecmp(h,"money out")) w=i;
          if (hasword(h,"deposit") || hasword(h,"deposits") || hasword(h,"credit") ||
              hasword(h,"credits") || !strcasecmp(h,"money in")) dep=i;
        }
      }
      if (card || (d>=0 && a>=0) || ((w>=0 || dep>=0) && (t>=0 || d>=0))) {
        di=d; ai=a; ti=card ? 1 : t; wi=w; ii=dep; ri=raw_col; gi=group_col; si=source_col;
        if(gi>=0 && ai>=0){wi=ii=-1;}
        else if(auto_mode && (wi>=0||ii>=0)){bank=1;bank_detected();}
        if(wi>=0 || ii>=0){if(ti<0)ti=0;if(di<0)di=1;}
        free(raw); free(cells); p=next; first=0; continue;
      }
      first=0;
    }
    /* A report is already classified. Do not rerun merchant, exclusion,
       or withdrawal rules on its saved values (including an empty key). */
    if(gi>=0 && ai>=0 && di>=0) {
      int dt=0; Money m;
      if(gi<n && ai<n && di<n && amount(cells[ai],&m)){
        if(ti>=0 && ti<n)read_date(cells[ti],year,0,&dt,0);
        report_entry(cells[di],cells[gi],ri>=0 && ri<n?cells[ri]:raw,
                     (double)m.cents,dt,si>=0 && si<n?cells[si]:NULL);
      }
      free(raw);free(cells);p=next;continue;
    }
    if (bank && (wi>=0 || ii>=0)) {
      int dt=0, result=0;
      Money m;
      if (ti<n && di<n && read_date(cells[ti],year,end,&dt,0)) {
        char *desc=trim(cells[di]);
        char *record=(ri>=0 && ri<n)?cells[ri]:raw;
        if (wi>=0 && wi<n && amount(cells[wi],&m) && m.cents && *desc) {
          char *tmp=copy_n(desc,strlen(desc));
          if (!tmp) result=-1;
          else {send_entry(desc,group_key(tmp,year,end,bank),record,(double)llabs(m.cents),dt); free(tmp);}
        }
        if (ii>=0 && ii<n && amount(cells[ii],&m) && m.cents)
          send_entry("Income","",record,-(double)llabs(m.cents),dt);
      }
      free(raw);free(cells);
      if(result)return result;
      p=next;continue;
    }
    int dt = 0, ok = 0, r = 0;
    char *joined = NULL, *desc = NULL;
    Money m;
    if (di >= 0 && ai >= 0) {
      if (di < n && ai < n) {
        desc = cells[di];
        ok = amount(cells[ai], &m);
        if (ti >= 0 && ti < n)
          read_date(cells[ti], year, 0, &dt, 0);
      }
    } else {
      joined = malloc(strlen(raw) + n + 1);
      if (!joined) {
        free(raw);
        free(cells);
        return -1;
      }
      char *w = joined;
      for (int i = card ? 1 : 0; i < n; i++) {
        char *v = trim(cells[i]);
        Money a;
        int found = amount(v, &a);
        if (!ok && found) {
          ok = 1;
          m = a;
        }
        if (!*v || (found && a.first == v && !*skip(a.after)))
          continue;
        if (w != joined)
          *w++ = ' ';
        size_t k = strlen(v);
        memcpy(w, v, k);
        w += k;
      }
      *w = 0;
      desc = joined;
    }
    if (ok && desc)
      r = emit(desc, m.cents, raw, charges, year, 0, dt, bank);
    free(joined);
    free(raw);
    free(cells);
    if (r)
      return r;
    p = next;
  }
  return 0;
}

/* slot indexes the displayed calendar window; -1 excludes older or undated rows. */
typedef struct {
  int32_t id, date, slot, reserved;
  int64_t cents;
} Tx;
_Static_assert(sizeof(Tx) == 24, "unexpected transaction layout");
static int compare(int a,int b){return (a>b)-(a<b);}
static int bymonth(const void *a,const void *b){
  const Tx *x=a,*y=b;return compare(x->date/100,y->date/100);
}
static int bygroup(const void *a,const void *b){
  const Tx *x=a,*y=b;
  return compare(x->id,y->id);
}
#define JS_MAX 9007199254740991LL
int summarize(Tx *rows, int n, int months) {
  if (months < 0 || months > 6) return -3;
  if (!n)
    return 0;
  int64_t bound = 0;
  for (int i = 0; i < n; i++) {
    int64_t v = rows[i].cents;
    if (v > JS_MAX - bound || v < bound - JS_MAX)
      return -3;
    bound += llabs(v);
  }
  qsort(rows, n, sizeof *rows, bymonth);
  for (int i = 0; i < n;) {
    int j = i;
    int64_t sum = 0;
    while (j < n && (rows[i].date/100) == (rows[j].date/100))
      sum += rows[j++].cents;
    if ((rows[i].date/100))
      send_month((rows[i].date/100), j - i, (double)sum);
    i = j;
  }
  qsort(rows,n,sizeof *rows,bygroup);
  for(int i=0;i<n;){
    int j=i;
    int64_t total=0,dated=0,spent[6]={0},changes[5]={0};
    while(j<n && rows[j].id==rows[i].id){
      const Tx *row=&rows[j++];
      total+=row->cents;
      if(row->date) dated+=row->cents;
      if(row->slot>=0 && row->slot<months) spent[row->slot]+=row->cents;
    }
    int64_t sum=0;
    for(int m=1;m<months;m++){
      changes[m-1]=spent[m]-spent[m-1];
      sum+=changes[m-1];
    }
    double trend=months>1 ? (double)sum/(months-1) : 0;
    send_group(rows[i].id,j-i,(double)total,trend,(double)dated,changes);
    i=j;
  }
  return 0;
}
void *allocate(unsigned n) { return malloc(n ? n : 1); }
void release(void *p) { free(p); }
