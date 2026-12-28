// seam/backing.ts — the calls between data and a backing (data 5,
// BACKING.md section 3).
//
// A backing holds a source's rows as bytes outside JavaScript: on a fero
// server, the kernel's row store, reached through fero's main-thread layer
// (the shell). data never sees the store, only these calls. They map one to
// one onto fero's SHAPES 10.1 calls 6 (read rows) and 7 (listen) and onto
// the items a take gives (10.3 kinds 7 and 8, 10.6), so the shell stays thin.
//
// The shipped twins of these types are in types/public.d.ts. This file is
// types and flag numbers only.

                                           

// The backing's own number for a row: its place in the store (fero's SHAPES
// 10.1). It differs from server to server and never leaves data.
                                                                    

// One row as a read gives it. data makes one and reuses it; the backing
// fills it. The bytes are fero's SHAPES section 4 form, at [at, at + len) of
// buf. The backing may reuse buf at its next call: data reads the bytes
// before it calls the backing again.
                          
                
                                                                                
                                                                                          
                                                               
                 
            
             
 

// data 5, D3 (P6 (a)): a backing of rows in two levels (backed(backing, {
// rows: 'grouped' })) is the same interface with a row named by its pair,
// partition then row: RowBacking<'grouped'>. Its find() and numOf() take
// the partition before the row's key, read() and pass() fill the row's
// partition beside its key, partOf() gives a number's partition beside
// keyOf()'s row key, and pass() given a partition visits that partition's
// rows only (fero's call 6, form 3). The Teller is the same: a notice names
// a number. A backing of one level leaves partOf out.
                                                                             
                                                            
                             
                                                
                                                                                                                              
                                                                                              
                                                         
                                                                                                                 
                                                                                       
                                                                                                           
                                                                                  
                                                                                                                                     
                                                                                                  
 

// What the backing tells data, once per take: begin, one notice per row
// the take changed, its records folded into it (or one again per row
// changed), end. data folds several notices of one row in a take in order
// the same way: one per record, as fero's kernel told a take before its
// SURFACE 5.15, or one per take when the shell tells several takes as one
// (BACKING.md B2). Never from inside a data call.
// Every begin is closed, on every path, by end or by abort (B2). end may
// throw clause 4's AggregateError when a view or a sink threw: the commit
// has then completed, and the source stays usable — unless the
// AggregateError holds the source's own fault: then the source is broken.
// The source breaks on a broken promise (B2 to B6), an abort, a backing
// call that throws (bind aside: size, find, read, numOf, keyOf, pass,
// listen), a row or change record whose bytes are not a value, or a take
// whose commit unwinds (data's own commit work; end then throws its
// error). A backing's fault never unwinds a commit: met as the take's
// commit runs, the commit completes for every other source, none of this
// source's views and sinks is told any of the take, and end throws the
// AggregateError holding the fault, once. From then on every read, take,
// view and sink made on it throws (BACKING.md section 4).
                         
                                                                                     
         
                  
                   
                
                                                                             
                
                                                                        
                                                                       
         
                                                                                             
                                               
                                                                                                         
 

// A notice's flags: fero's SHAPES 10.6 field 1 (BACKING.md B3).
export const TYPE_MASK = 0b11 // bits 0 and 1: the change type, 0 update, 1 insert, 2 remove
export const BEFORE = 1 << 2 // bit 2: the row before follows (a row's first notice in a take; told one a row, every notice)
export const SAME = 1 << 3 // bit 3: the row's records left it as it was; no bytes follow
export const FIELDS = 1 << 4 // bit 4: the bytes hold only the listeners' fields (fero's proposal; not built)
export const OUT = 1 << 5 // bit 5: the row is taken out (a whole remove; told one a row, there before and not now); no bytes follow
