package com.quantonedge.app.ai

/**
 * The chat as a stack of pages, browsed like a browser's history. Every question is a page: its answer, the
 * suggestions that came with it, and what it was about. The pill strip always shows the latest page — Back (naming
 * the page it returns to), then that page's suggestions — until Back is tapped. Then it shows the page being
 * revisited: Back, Forward, that page's own suggestions, and a jump to the latest. Asking anything new adds a page at
 * the end and leaves navigation. [A] is whatever marks the page's place in the thread (a view; a string in tests).
 */
class PageStack<A>(private val max: Int = 80) {
    class Page<A>(val id: Int, val title: String, val question: String, val anchor: A?) {
        var pills: List<String> = emptyList()
        var tap: ((String) -> Unit)? = null
        /** What the page is about ("Infosys", "Nifty IT"), for the history list. */
        var about: List<String> = emptyList()
        /** The chat's own snapshot of its context on this page, put back when the page is revisited. */
        var context: Any? = null
    }

    sealed interface Item {
        data class Back(val title: String) : Item
        data class Forward(val title: String) : Item
        data object Latest : Item
        data class Pill(val text: String) : Item
        /** [at] is the 1-based position while navigating, else null. */
        data class History(val count: Int, val at: Int?) : Item
    }

    private val list = ArrayList<Page<A>>()
    private var nextId = 1
    private var cursor = -1

    val pages: List<Page<A>> get() = list
    val size get() = list.size
    val current: Page<A>? get() = list.getOrNull(cursor)
    val latest: Page<A>? get() = list.lastOrNull()
    val previous: Page<A>? get() = list.getOrNull(cursor - 1)
    val next: Page<A>? get() = list.getOrNull(cursor + 1)
    /** True while an earlier page is being revisited. */
    val navigating get() = cursor in 0 until list.lastIndex

    /** A new page at the end; it becomes the one shown, whatever was being revisited. */
    fun push(title: String, question: String, anchor: A?): Page<A> {
        val p = Page(nextId++, short(title, 44), question, anchor)
        list += p
        while (list.size > max) list.removeAt(0)
        cursor = list.lastIndex
        return p
    }

    fun back(): Page<A>? = previous?.also { cursor-- }
    fun forward(): Page<A>? = next?.also { cursor++ }
    fun toLatest(): Page<A>? { cursor = list.lastIndex; return current }
    fun jump(id: Int): Page<A>? = list.indexOfFirst { it.id == id }.takeIf { it >= 0 }?.let { cursor = it; current }
    fun clear() { list.clear(); cursor = -1 }

    /** What the strip shows for the page under the cursor, in order. At most [limit] of the page's own suggestions. */
    fun strip(limit: Int = 6): List<Item> {
        val cur = current ?: return emptyList()
        return buildList {
            previous?.let { add(Item.Back(short(it.title))) }
            next?.let { add(Item.Forward(short(it.title))) }
            if (cursor < list.lastIndex - 1) add(Item.Latest)
            cur.pills.take(limit).forEach { add(Item.Pill(it)) }
            if (list.size >= 3) add(Item.History(list.size, (cursor + 1).takeIf { navigating }))
        }
    }

    companion object {
        /** A page title cut to fit a pill, on a word where one is near. */
        fun short(title: String, n: Int = 20): String {
            val t = title.replace(Regex("""\s+"""), " ").trim()
            if (t.length <= n) return t
            val cut = t.take(n - 1)
            val word = cut.lastIndexOf(' ')
            return (if (word >= n * 3 / 5) cut.take(word) else cut).trimEnd(' ', '·', ',', '-', ':') + "…"
        }
    }
}
