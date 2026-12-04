"""Rush Hour: a multithreaded online order processing system for a supermarket.

Read the modules in this order to follow how an order moves through the system:

1. config.py     - all the numbers we chose (worker counts, timeouts, stock)
2. order.py      - one order and the rules for changing its state
3. inventory.py  - the stock, with one lock per product
4. board.py      - the status board every thread reports to
5. payment.py    - the fake payment gateway
6. service.py    - the threads, queues and semaphore that tie it all together
7. recorder.py   - writes the final outcomes to a file
"""
