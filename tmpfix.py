import re
p='backend/src/services/articleRepository.ts'
s=open(p).read()
s=s.replace("      if (isPopularitySort) {", "      if (true) {", 1)
pat = re.compile(r"      const ordered = this\.applySort\(base, sort\);.*?return \{\n        items,\n        total,\n        page,\n        pageSize,\n        hasMore: \(page - 1\) \* pageSize \+ items\.length < total,\n      \};\n", re.S)
s2 = pat.sub("", s, count=1)
# also add recentDays to the filterAndSortInMemory call in the in-memory block
s2 = s2.replace("        sort,\n        });\n        const start = (page - 1) * pageSize;",
                "        sort,\n        recentDays,\n      });\n        const start = (page - 1) * pageSize;", 1)
open(p,'w').write(s2)
print("done")
