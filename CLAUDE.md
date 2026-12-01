# Meeting Agent

QA komandası üçün görüş agenti: görüş transkriptindən QA tapşırıqlarını çıxarır, insan təsdiqindən sonra təhlükəsiz icra edir.

- **Arxitektura, plan və qərarlar:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Böyük dəyişiklikdən əvvəl oxu, qərar dəyişəndə yenilə.
- **Birinci prioritet təhlükəsizlik və şəffaflıqdır** (ARCHITECTURE.md, bölmə 0 və 8). İnsan təsdiqi olmadan xarici dəyişiklik edilmir. Executor-a Bash verilmir.
- **Testlər:** `python -m unittest discover -s tests -v` (Windows-da `py` da olar) və `claude plugin test .`. Hər dəyişiklikdən sonra hər ikisi keçməlidir.
- **Python 3.11+**, yalnız stdlib. Yeni asılılığı səbəbi olmadan əlavə etmə.
- Layihə bir neçə kompüterdə işlənir: sənəd və kodda konkret yol (istifadəçi qovluğu, disk) yazma, `<qa-repo-qovluğu>` kimi şərti nümunə işlət.
- İstifadəçi Azərbaycan dilində yazır. Cavablar qısa və lakonik olsun.
