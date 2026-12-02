# Data structures — revision notes

## Arrays and linked lists
An array stores elements in contiguous memory and supports constant-time access by index. Inserting an element in the middle of a fixed-length array representation generally requires shifting later elements.

A linked list stores values in nodes connected by references. Accessing an arbitrary position requires following links from a starting point. Inserting after a known node can be done by changing a small number of references. Locating that node may itself take linear time.

## Stacks and queues
A stack follows last in, first out (LIFO): the most recently added item is removed first. Typical operations are push, pop, and peek. A stack can help track nested function calls or evaluate matching parentheses.

A queue follows first in, first out (FIFO): the earliest added item is removed first. Typical operations are enqueue and dequeue. Queues are useful for scheduling tasks and for breadth-first traversal.

## Graph traversal
Breadth-first search (BFS) explores a graph in layers using a queue. On an unweighted graph, BFS can find a path with the fewest edges from a starting vertex to a reachable vertex.

Depth-first search (DFS) explores along a branch before backtracking. It can use recursion or an explicit stack. With adjacency lists, both BFS and DFS take O(V + E) time, where V is the number of vertices and E is the number of edges.

## Hash tables
A hash table uses a hash function to map keys to storage locations. Different keys can map to the same location; this is called a collision. Chaining stores multiple entries in a bucket, while open addressing searches for another available slot.

Under suitable assumptions about the hash function and load factor, average lookup can be constant time. This is an average-case statement, not a guarantee that every lookup is constant time.

## Scope of these notes
These notes do not cover Dijkstra's algorithm, database transactions, or machine-learning architectures.

